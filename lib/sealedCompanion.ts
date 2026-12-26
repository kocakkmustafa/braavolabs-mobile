/**
 * A sealed relay session on this phone (ONY-15): which computer the owner
 * allowed here, joining with this phone's lasting key, and the opened content as
 * ordinary companion events. Contract: platform docs/relay-sealed-envelope.md.
 *
 * No react-native or expo import: storage, randomness and the network come in.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { isBaseSessionEvent, relaySignals, sanitizeSessionEvents, type ApprovalRequestEvent, type RelaySignal, type SessionEvent } from "./companion";
import type { RelayKey } from "./phoneInstallation";
import { fingerprint, isPublicKey, isSealedPayload, parseSealed, RELAY_BUFFER, type AnySealedFrame, type SealedCrypto, type SealedPeer } from "./relay-sealed-core";
import { nobleSealedCrypto } from "./relay-sealed-noble";
import { SealedPhone } from "./relay-sealed-phone";

/** Build flag, OFF unless exactly "1". Off: nothing opts in and no computer is asked about. */
export const SEALED_COMPANION = process.env.EXPO_PUBLIC_SEALED_RELAY === "1";

// ── text codec ──────────────────────────────────────────────────────────
// Hermes has no strict TextDecoder everywhere, so both halves are here.

export function encodeText(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.codePointAt(i)!;
    if (code > 0xffff) i++;
    else if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd; // a lone half, as TextEncoder does
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return Uint8Array.from(out);
}

/** Throws unless the bytes are exactly what encodeText makes from the result. */
export function decodeText(bytes: Uint8Array): string {
  const parts: string[] = [];
  let part = "";
  for (let i = 0; i < bytes.length; ) {
    const first = bytes[i]!;
    const extra = first < 0x80 ? 0 : first >= 0xf0 ? 3 : first >= 0xe0 ? 2 : 1;
    let code = extra === 0 ? first : first & (0x3f >> extra);
    for (let k = 1; k <= extra; k++) code = (code << 6) | ((bytes[i + k] ?? 0) & 63);
    if (code > 0x10ffff) throw new Error("utf-8");
    part += String.fromCodePoint(code);
    i += extra + 1;
    if (part.length > 4096) { parts.push(part); part = ""; }
  }
  const text = parts.join("") + part;
  const back = encodeText(text);
  if (back.length !== bytes.length || back.some((b, i) => b !== bytes[i])) throw new Error("utf-8");
  return text;
}

export const phoneCrypto = (random: (length: number) => Uint8Array): SealedCrypto =>
  nobleSealedCrypto({ random, encode: encodeText, decode: decodeText });

// ── what this phone remembers, per account ──────────────────────────────

const digest = (text: string) => [...sha256(encodeText(text)).subarray(0, 16)].map(b => b.toString(16).padStart(2, "0")).join("");
type Store = { getItem(name: string): Promise<string | null>; setItem(name: string, value: string): Promise<void> };
type Account = Readonly<{ tenantId: string; userId: string }>;

/** Computers the owner allowed: one entry each, so none is ever forgotten to make room. */
function computers(store: Store, { tenantId, userId }: Account) {
  const name = (host: SealedPeer) => `bv.relay.computer.${digest(`${tenantId}\n${userId}\n${host.kid}`)}`;
  return {
    async known(host: SealedPeer): Promise<"new" | "same" | "changed"> {
      const pin = await store.getItem(name(host));
      return pin === null ? "new" : pin === digest(host.publicKey) ? "same" : "changed";
    },
    allow: (host: SealedPeer) => store.setItem(name(host), digest(host.publicKey)),
  };
}

const MAX_SESSIONS = 40; // one secure-storage entry holds about 2 kB
/**
 * Sessions this phone has seen sealed. The server says which sessions are
 * sealed; once it has said so it cannot take it back and have the owner's
 * words sent readable.
 */
export function sealedSessions(store: Store, { tenantId, userId }: Account) {
  const name = `bv.relay.sealed.${digest(`${tenantId}\n${userId}`)}`;
  const read = async () => (await store.getItem(name) ?? "").split(" ").filter(Boolean);
  return {
    has: async (sessionId: string) => (await read()).includes(digest(sessionId)),
    async add(sessionId: string) {
      const seen = await read(), id = digest(sessionId);
      if (!seen.includes(id)) await store.setItem(name, [...seen, id].slice(-MAX_SESSIONS).join(" "));
    },
  };
}

// ── one session ─────────────────────────────────────────────────────────

/**
 * `noPhone`: this phone has no lasting key in this login. `reconnect`: it has
 * one, but the server does not count it (any more): connect this phone again.
 * `oldServer`: the server does not know lasting keys yet; nothing is signed.
 * `ask`: a new computer, the owner compares the letters. `changed`: another key
 * under an allowed computer, never opened. `ready`: allowed before, one tap
 * joins; later keys of the computer in this session need no tap. `announced`:
 * the owner still has to allow this phone on the computer.
 */
export type SealedStep = "loading" | "noPhone" | "reconnect" | "oldServer" | "ask" | "changed" | "ready" | "waiting" | "announced" | "locked" | "open" | "failed";
export type SealedView = Readonly<{ step: SealedStep; computer?: string; phone?: string }>;

/** The offline choice and the re-check before a resend, as for a readable command. */
export type Sending = { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean };

export interface SealedCompanionOptions {
  sessionId: string;
  tenantId: string;
  userId: string;
  crypto: SealedCrypto;
  store: Store;
  /** This phone's lasting key in this login, or null. */
  phone(): Promise<RelayKey | null>;
  peers(): Promise<unknown>;
  /** Whether the server counts this phone's key: a key it does not count can be replaced in Settings. */
  counted?(kid: string, yes: boolean): void;
  /** `sending`: what the owner's command came with; absent for a key frame. `tapped`: that key frame follows a tap of the owner. */
  post(frame: AnySealedFrame, sending?: Sending, tapped?: boolean): Promise<void>;
  onEvents(events: SessionEvent[]): void;
  /** The computer's turn and its receipts, which come sealed like its content (MOB-07). */
  onSignals?(signals: RelaySignal[]): void;
  onView(view: SealedView): void;
}

function hostOf(answer: unknown, sessionId: string): SealedPeer {
  const { sessionId: named, host } = (answer ?? {}) as { sessionId?: unknown; host?: { kid?: unknown; publicKey?: unknown } };
  if (named !== sessionId || typeof host?.kid !== "string" || host.kid.length > 200 ||
      !/^executor\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[\x21-\x2d\x2f-\x7e]+$/.test(host.kid) || !isPublicKey(host.publicKey))
    throw new Error("Unexpected answer");
  return { kid: host.kid, publicKey: host.publicKey };
}

/** How long after a tap a join may still ask about offline mode. Later it comes by itself, and nobody expects a question. */
const TAP_MS = 10_000;

export function createSealedCompanion(o: SealedCompanionOptions) {
  const { crypto: c } = o;
  const pins = computers(o.store, o);
  let view: SealedView = { step: "loading" };
  let host: SealedPeer | null = null;
  let me: RelayKey | null = null;
  let session: { sealed: SealedPhone; end(): void } | null = null;
  let withheld = false; // the server keeps sealed frames back from this phone
  let turn = 0; // a later load, a new phone or closing retires what is still on its way
  let closed = false;
  let sending: Sending = {};
  let tappedAt = -Infinity;
  // What the relay delivered: a phone that registers later still needs the key frame.
  const frames: unknown[] = [];
  const places = new Map<string, { seq: number; ts: string }>();
  let turnAt = { epoch: 0, ctr: 0 }; // frames vouched for later are older than what was already shown

  const show = (step: SealedStep) => {
    if (closed) return;
    view = Object.freeze({ step, ...(host ? { computer: fingerprint(c, host.publicKey) } : {}), ...(me ? { phone: fingerprint(c, me.publicKey) } : {}) });
    o.onView(view);
  };
  const usable = (key: RelayKey | null) => !!key && !key.signal.aborted && key.tenantId === o.tenantId && key.userId === o.userId;
  const end = () => {
    session?.end();
    session = null;
  };

  async function load(): Promise<void> {
    const mine = ++turn;
    end();
    host = me = null;
    show("loading");
    try {
      const key = await o.phone();
      if (mine !== turn || closed) return;
      if (!usable(key)) return show("noPhone");
      me = key;
      const answer = await o.peers();
      const found = hostOf(answer, o.sessionId);
      const known = await pins.known(found);
      if (mine !== turn || closed) return;
      if (!usable(key)) { me = null; return show("noPhone"); }
      // `you`: the key the server counts for this login. A server from before lasting keys does not say.
      const { you } = answer as { you?: unknown };
      if (you !== undefined) o.counted?.(key!.kid, you === key!.kid);
      if (you !== key!.kid) return show(you === undefined ? "oldServer" : "reconnect");
      host = found;
      show(known === "new" ? "ask" : known === "same" ? "ready" : "changed");
    } catch { if (mine === turn) show("failed"); }
  }

  function start() {
    const key = me;
    if (!key || !usable(key) || !host) { me = null; return show("noPhone"); }
    end();
    const sealed = new SealedPhone({
      sessionId: o.sessionId, crypto: c, host,
      me: key,
      post: frame => {
        if (frame.type === "sealed") return o.post(frame, sending);
        const byHand = Date.now() - tappedAt < TAP_MS;
        tappedAt = -Infinity;
        return o.post(frame, undefined, byHand);
      },
      onState: state => { if (session?.sealed === sealed) show(state); },
      onEvents: shown => {
        if (session?.sealed !== sealed) return;
        const told = shown.filter(({ epoch, ctr, event }) => {
          if (event.type !== "turn") return event.type === "command-receipt";
          if (epoch < turnAt.epoch || (epoch === turnAt.epoch && ctr < turnAt.ctr)) return false;
          turnAt = { epoch, ctr };
          return true;
        });
        if (told.length) o.onSignals?.(relaySignals(told.map(({ event }) => event)));
        // Only content comes sealed; status and approval requests are read from the server's own frames.
        o.onEvents(sanitizeSessionEvents(shown.map(({ epoch, ctr, event }) => ({ ...event, sessionId: o.sessionId, ...places.get(`${epoch} ${ctr}`) })))
          .filter(event => isBaseSessionEvent(event) && event.type !== "status" && event.type !== "approval-request"));
      },
    });
    const gone = () => { if (session?.sealed === sealed) { end(); me = null; show("noPhone"); } };
    key.signal.addEventListener("abort", gone);
    tappedAt = Date.now(); // only the owner's tap comes here
    session = { sealed, end() { key.signal.removeEventListener("abort", gone); sealed.close(); } };
    show("waiting");
    for (const frame of frames) void sealed.receive(frame);
  }

  return {
    view: () => view,
    load,
    /** The owner compared the letters. Only here a computer is ever added. */
    async allow() {
      if (view.step !== "ask" || !host) return;
      const mine = ++turn;
      const asked = host;
      show("loading");
      try { await pins.allow(asked); } catch { if (mine === turn) show("failed"); return; }
      if (mine === turn && !closed) start();
    },
    open() { if (view.step === "ready") start(); },
    retry() {
      if ((view.step === "locked" || view.step === "announced") && session) { tappedAt = Date.now(); return session.sealed.join(); }
      return ["failed", "noPhone", "reconnect", "oldServer"].includes(view.step) ? load() : Promise.resolve();
    },
    /**
     * A page from the relay. Everything that is not sealed is left to the caller. `refused`: the server keeps the
     * sealed frames back, because this login has no live lasting key. True once that is over: read again from 0.
     */
    receive(raw: readonly unknown[] | undefined | null, refused = false): boolean {
      if (refused) {
        if (!withheld) {
          withheld = true;
          frames.length = 0;
          places.clear();
          if (me) { turn++; end(); o.counted?.(me.kid, false); show("reconnect"); }
        }
        return false;
      }
      if (withheld) {
        withheld = false;
        if (view.step === "reconnect") void load();
        return true;
      }
      for (const item of Array.isArray(raw) ? raw : []) {
        if (!isSealedPayload(item)) continue;
        const frame = parseSealed(item);
        const { seq, ts } = item as { seq?: unknown; ts?: unknown };
        if (!frame) continue;
        if (frame.type === "sealed" && typeof seq === "number" && typeof ts === "string") {
          places.set(`${frame.epoch} ${frame.ctr}`, { seq, ts });
          if (places.size > 4 * RELAY_BUFFER) places.delete(places.keys().next().value!);
        }
        frames.push(item);
        if (frames.length > RELAY_BUFFER) frames.shift();
        void session?.sealed.receive(item);
      }
      return false;
    },
    /** The text of a readable approval request, or null while Yes must stay unavailable. */
    dialog(request: Pick<ApprovalRequestEvent, "actionId" | "kind" | "dialogText">): string | null {
      return view.step === "open" ? session?.sealed.dialog(request) ?? null : null;
    },
    async steer(message: string, how: Sending = {}, ids: { commandId?: string; turnId?: string } = {}) {
      if (view.step !== "open" || !session) throw new Error("Unavailable");
      sending = how;
      try { await session.sealed.steer({ message, ...ids }); } finally { sending = {}; }
    },
    /** The sealed half of a Yes; the caller sends the readable one after it. */
    async approve(actionId: string, how: Sending = {}) {
      if (view.step !== "open" || !session) throw new Error("Unavailable");
      sending = how;
      try { await session.sealed.approve(actionId); } finally { sending = {}; }
    },
    close() {
      closed = true;
      turn++;
      end();
      frames.length = 0;
      places.clear();
    },
  };
}
export type SealedCompanion = ReturnType<typeof createSealedCompanion>;

/**
 * What of a sealed session's own frames may be shown: the server's lifecycle
 * and approval routing. Readable content in such a session comes from no
 * computer the owner allowed, so it is dropped.
 */
export const readableInSealed = (event: SessionEvent) => event.type === "status" || event.type === "approval-request";
