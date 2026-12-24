import { ApiError, apiFetch, type AuthSessionSnapshot, type CallerRequest } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import {
  type Account, callerInput, canonicalJson, enrollmentInput, installationSeed, installationUuid, isCallerInput, isEnrollmentInput,
  type Installation,
} from "./callerStatement";
import { pushSessionId } from "./pushOwnership";
import { isLastingRelayInput, lastingKid } from "./relaySigner";

type Result = (value: unknown) => void;
/** native/phone-key/InstallationKey: a value, null (none, or refused) or false (the store could not be read or changed). */
export type InstallationBridge = {
  read(api: string, tenant: string, user: string, result: Result): void;
  create(api: string, tenant: string, user: string, keyId: string, result: Result): void;
  sign(api: string, tenant: string, user: string, input: string, result: Result): void;
  remove(api: string, tenant: string, user: string, result: Result): void;
};

type Deps = {
  api: string;
  bridge: InstallationBridge | undefined;
  storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> };
  owner(): AuthSessionSnapshot;
  /** Resolves once the stored sign-in is read. */
  ready: Promise<unknown>;
  subscribe(change: () => void): () => void;
  sha256(text: string): Promise<string>;
  uuid(): string;
};

/** `login`: the sign-in this key was made in. `live` only after the server's 201; anything else is only there to be removed. */
type Kept = Installation & Readonly<{ api: string; login: string; live: boolean }>;

/** ONY-15: this phone's lasting key for sealed sessions. `signal` ends with the key, the login or the account. */
export type RelayKey = Account & Readonly<{
  kid: string; publicKey: string; signal: AbortSignal;
  /** Signs only an agreement statement of a sealed session under this very id. Asks for nothing. */
  sign(statement: string): Promise<string>;
}>;

const SLOT = "braavolabs-phone-installation";
/** A request never waits longer than this for its proof; it then goes without. */
const SIGN_MS = 3_000;
const NATIVE_MS = 20_000;
const SIGNATURE = /^[A-Za-z0-9_-]{85}[AQgw]$/;
const UNSIGNED = ["/auth/", "/device-pairing/", "/executor/v1/"];
const unavailable = () => new Error("Phone proof unavailable");
/** This sign-in has no stable id, so no key can be bound to it. A new sign-in gets one. */
export class LoginWithoutId extends Error {}

export function createPhoneInstallation(deps: Deps) {
  const { api, bridge, storage, owner } = deps;
  let kept: Kept | null = null;
  /** The server refused a proof of this installation: it no longer counts as connected, so the person can connect again. */
  let refused: string | null = null;
  /** The sealed session said so. The server's list names every key that was not removed, so it cannot take this back. */
  let uncounted = false;
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach(fn => fn());
  let life = new AbortController();
  const set = (next: Kept | null) => {
    const before = life;
    life = new AbortController();
    kept = next;
    refused = null;
    uncounted = false;
    before.abort();
    tell();
  };

  const matches = (k: Kept, who: AuthSessionSnapshot, token = who.token) => k.live && k.api === api && !!who.token &&
    k.tenantId === who.tenantId && k.userId === who.userId && k.login === pushSessionId(who.token) && k.login === pushSessionId(token);
  const current = () => kept && matches(kept, owner()) ? kept : null;

  function native(send: (b: InstallationBridge, result: Result) => void, ms = NATIVE_MS) {
    return new Promise<unknown>(resolve => {
      const timer = setTimeout(() => resolve(false), ms);
      const done = (value: unknown) => { clearTimeout(timer); resolve(value); };
      try { if (bridge) send(bridge, done); else done(false); } catch { done(false); }
    });
  }
  /** One change at a time: nothing removes a key while another step makes it. */
  function next<T>(work: () => Promise<T>): Promise<T> {
    const task = queue.then(work, work);
    queue = task.catch(() => {});
    return task;
  }

  /** Off this phone. What could not be removed now stays marked and is tried again at the next start. */
  async function erase(k: Kept) {
    if (kept === k) set(null);
    await storage.setItem(SLOT, JSON.stringify({ ...k, live: false })).catch(() => {});
    const gone = await native((b, r) => b.remove(k.api, k.tenantId, k.userId, r)) === true;
    if (gone) await storage.removeItem(SLOT).catch(() => {});
    return gone;
  }
  /** Best effort: the server also ends it with its paired phone, the role or the login. */
  const endOnServer = (k: Installation, token: string | null) => !token || !k.installationId ? Promise.resolve()
    : removeInstallation(token, k.installationId, 5_000).catch(() => {});

  const loaded = next(async () => {
    await deps.ready;
    const text = await storage.getItem(SLOT).catch(() => null);
    if (!text) return;
    let k: Kept;
    try { k = JSON.parse(text); } catch { await storage.removeItem(SLOT).catch(() => {}); return; }
    if (matches(k, owner())) {
      const found = await native((b, r) => b.read(k.api, k.tenantId, k.userId, r));
      // false: the store could not be read now. Then requests go without a proof, and nothing is thrown away.
      if (found === false || (typeof found === "string" && found.startsWith(k.keyId + "."))) {
        if (matches(k, owner())) { set(k); return; }
      }
    }
    const who = owner();
    // An enrollment whose answer never came may stand on the server.
    if (k.api === api && k.tenantId === who.tenantId && k.userId === who.userId) void endOnServer(k, who.token);
    await erase(k);
  });
  loaded.catch(() => {});

  // Another account, another login or none: the key goes at once.
  deps.subscribe(() => {
    const k = kept;
    if (k && !matches(k, owner())) { set(null); void next(() => erase(k)); }
  });

  /** The header value for this one attempt, or null: the request then goes without it and the server decides. */
  async function prove({ method, path, body, token }: CallerRequest): Promise<string | null> {
    if (!/^(POST|PUT|PATCH|DELETE)$/.test(method) || UNSIGNED.some(p => path.startsWith(p))) return null;
    await loaded.catch(() => {});
    const k = kept;
    if (!k || !matches(k, owner(), token)) return null;
    const bodyHash = await deps.sha256(canonicalJson(body === null ? null : JSON.parse(body)));
    const operation = method === "POST" && path === "/media/generate" ? "media.generate" : `${method} ${path}`;
    const requestId = deps.uuid(), at = Date.now();
    const input = callerInput(k, operation, requestId, at, bodyHash);
    if (!isCallerInput(input, k, at)) return null;
    const signature = await native((b, r) => b.sign(k.api, k.tenantId, k.userId, input, r), SIGN_MS);
    if (kept !== k || !matches(k, owner(), token) || typeof signature !== "string" || !SIGNATURE.test(signature)) return null;
    return `1.phone.${k.installationId}.${k.keyId}.${requestId}.${at}.${signature}`;
  }

  /** The server says whether it counts this installation. The key itself stays until another one replaces it. */
  function counted(installationId: string, yes: boolean, bySession = true) {
    if (kept?.installationId !== installationId || (yes && uncounted && !bySession)) return;
    if (bySession) uncounted = !yes;
    if (yes === (refused !== installationId)) return;
    refused = yes ? null : installationId;
    tell();
  }

  return {
    /** The installation this sign-in can prove itself with. */
    current: () => { const id = current()?.installationId; return id && id !== refused ? id : null; },
    /** The same, also after a refusal: it goes on signing, because the refusal may have been a wrong clock or a fault. */
    held: () => current()?.installationId ?? null,
    refusedProof(proof: string) { counted(proof.split(".")[2], false, false); },
    /** The server still lists it. */
    listed(installationId: string) { counted(installationId, true, false); },
    counted: (installationId: string, yes: boolean) => counted(installationId, yes),
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    sign(request: CallerRequest): Promise<string | null> {
      return new Promise(resolve => {
        const timer = setTimeout(resolve, SIGN_MS, null);
        void prove(request).catch(() => null).then(value => { clearTimeout(timer); resolve(value); });
      });
    },

    /** Null without a live key of this login, or while the phone's store cannot be read. */
    async relayKey(): Promise<RelayKey | null> {
      await loaded.catch(() => {});
      const k = current();
      if (!k) return null;
      const { signal } = life;
      const found = await native((b, r) => b.read(k.api, k.tenantId, k.userId, r));
      const publicKey = typeof found === "string" && found.startsWith(k.keyId + ".") ? found.slice(k.keyId.length + 1) : "";
      if (signal.aborted || current() !== k || !/^04[0-9a-f]{128}$/.test(publicKey)) return null;
      return {
        tenantId: k.tenantId, userId: k.userId, kid: lastingKid(k.installationId, k.keyId), publicKey, signal,
        async sign(statement) {
          const mine = () => !signal.aborted && current() === k;
          if (!mine() || !isLastingRelayInput(statement, k.installationId, k.keyId)) throw unavailable();
          const signature = await native((b, r) => b.sign(k.api, k.tenantId, k.userId, statement, r));
          if (!mine() || typeof signature !== "string" || !SIGNATURE.test(signature)) throw unavailable();
          return signature;
        },
      };
    },

    /**
     * The person started it, inside a live pairing. One fingerprint of the paired key vouches for a new lasting key.
     * Nothing counts before the server's 201; whatever fails or gets lost ends here and on the server, and starts again.
     */
    enroll: (phone: PhoneSession, title: string, signal: AbortSignal) => next(async () => {
      const who = owner(), login = pushSessionId(who.token);
      const still = () => !signal.aborted && phoneMatches(phone, owner()) && owner().token === who.token;
      const device = phone.credential?.();
      if (who.token && !login) throw new LoginWithoutId();
      if (!bridge || !login || !device || !phone.confirmInstallation || !still()) throw unavailable();
      const account = { tenantId: who.tenantId!, userId: who.userId! };
      const old = kept;
      if (old) await endOnServer(old, who.token);
      // Also a key that an interrupted start left behind.
      if (old && !await erase(old)) throw unavailable();
      if (await native((b, r) => b.remove(api, account.tenantId, account.userId, r)) !== true || !still()) throw unavailable();

      const keyId = deps.uuid();
      let made: Kept | null = null, sent = false;
      try {
        const publicKey = await native((b, r) => b.create(api, account.tenantId, account.userId, keyId, r));
        if (typeof publicKey !== "string" || !/^04[0-9a-f]{128}$/.test(publicKey)) throw unavailable();
        const installationId = installationUuid(await deps.sha256(installationSeed(account, publicKey)));
        made = { ...account, api, login, installationId, keyId, live: false };
        await storage.setItem(SLOT, JSON.stringify(made));
        const issuedAtMs = Date.now();
        const input = enrollmentInput({ ...made, deviceId: device.deviceId, deviceKeyId: device.keyId, publicKey, issuedAtMs });
        if (!isEnrollmentInput(input, { ...made, publicKey }, issuedAtMs)) throw unavailable();
        const signature = await native((b, r) => b.sign(api, account.tenantId, account.userId, input, r));
        if (typeof signature !== "string" || !SIGNATURE.test(signature) || !still()) throw unavailable();
        const approval = await phone.confirmInstallation(input, title, signal);
        if (!still()) throw unavailable();
        sent = true;
        const answer = await apiFetch<{ installationId?: unknown; keyId?: unknown } | null>("/media/phone-installations", {
          method: "POST", token: who.token, signal, expectedStatus: 201, skipAuthRefresh: true, cache: "no-store", redirect: "error",
          body: JSON.stringify({ installationId, keyId, publicKey, deviceId: device.deviceId, deviceKeyId: device.keyId, issuedAtMs, approval, signature }),
        });
        // The pairing may end while the server answers; the login may not.
        const live: Kept = { ...made, live: true };
        if (answer?.installationId !== installationId || answer.keyId !== keyId || !matches(live, owner())) throw unavailable();
        await storage.setItem(SLOT, JSON.stringify(live));
        if (!matches(live, owner())) throw unavailable();
        set(live);
      } catch (e) {
        if (made && sent) await endOnServer(made, who.token);
        await erase(made ?? { ...account, api, login, installationId: "", keyId, live: false });
        throw e;
      }
    }),

    /** Sign-out: off the server before the login ends there, and off this phone in any case. */
    signOut(token: string): Promise<void> {
      const k = kept;
      if (!k || k.login !== pushSessionId(token)) return Promise.resolve();
      set(null);
      void next(() => erase(k));
      return endOnServer(k, token);
    },
    /** The server no longer has it, for example after a removal in the list. */
    forget(installationId: string) {
      const k = kept;
      return k?.installationId === installationId ? next(() => erase(k)) : Promise.resolve(true);
    },
  };
}
export type PhoneInstallation = ReturnType<typeof createPhoneInstallation>;

/** Final. A 404 means that it is not there any more. */
export async function removeInstallation(token: string, installationId: string, timeoutMs?: number) {
  try {
    await apiFetch(`/media/phone-installations/${installationId}`, { method: "DELETE", token, skipAuthRefresh: true, timeoutMs });
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
}
