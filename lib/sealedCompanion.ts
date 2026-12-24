/**
 * A sealed relay session on this phone (ONY-15): which computer the owner
 * allowed here, joining with the paired phone key, and the opened content as
 * ordinary companion events. Contract: platform docs/relay-sealed-envelope.md.
 *
 * No react-native or expo import: storage, randomness and the network come in.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import type { PhoneSession } from "./approvalRecipient";
import { isBaseSessionEvent, sanitizeSessionEvents, type ApprovalRequestEvent, type SessionEvent } from "./companion";
import { relayKid } from "./relaySigner";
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
 * `noPhone`: this phone is not registered (or its key is gone). `ask`: a new
 * computer, the owner compares the letters. `changed`: another key under an
 * allowed computer, never opened. `ready`: allowed before, one tap joins.
 * `announced`: the owner still has to allow this phone on the computer.
 * `renewed`: the computer made a new key; joining again is the owner's tap.
 */
export type SealedStep = "loading" | "noPhone" | "ask" | "changed" | "ready" | "waiting" | "renewed" | "announced" | "locked" | "open" | "failed";
export type SealedView = Readonly<{ step: SealedStep; computer?: string; phone?: string }>;

/** The offline choice and the re-check before a resend, as for a readable command. */
export type Sending = { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean };

export interface SealedCompanionOptions {
  sessionId: string;
  tenantId: string;
  userId: string;
  crypto: SealedCrypto;
  store: Store;
  phone(): PhoneSession | null;
  peers(): Promise<unknown>;
  /** `sending`: what the owner's command came with; absent for a key frame, which follows the owner's tap to join. */
  post(frame: AnySealedFrame, sending?: Sending): Promise<void>;
  onEvents(events: SessionEvent[]): void;
  onView(view: SealedView): void;
}

function hostOf(answer: unknown, sessionId: string): SealedPeer {
  const { sessionId: named, host } = (answer ?? {}) as { sessionId?: unknown; host?: { kid?: unknown; publicKey?: unknown } };
  if (named !== sessionId || typeof host?.kid !== "string" || host.kid.length > 200 ||
      !/^executor\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[\x21-\x2d\x2f-\x7e]+$/.test(host.kid) || !isPublicKey(host.publicKey))
    throw new Error("Unexpected answer");
  return { kid: host.kid, publicKey: host.publicKey };
}

export function createSealedCompanion(o: SealedCompanionOptions) {
  const { crypto: c } = o;
  const pins = computers(o.store, o);
  let view: SealedView = { step: "loading" };
  let host: SealedPeer | null = null;
  let session: { phone: PhoneSession; sealed: SealedPhone; end(): void } | null = null;
  let turn = 0; // a later load, a new phone or closing retires what is still on its way
  let closed = false;
  let sending: Sending = {};
  // What the relay delivered: a phone that registers later still needs the key frame.
  const frames: unknown[] = [];
  const places = new Map<string, { seq: number; ts: string }>();

  const show = (step: SealedStep) => {
    if (closed) return;
    const own = o.phone()?.credential?.()?.publicKey;
    view = Object.freeze({ step, ...(host ? { computer: fingerprint(c, host.publicKey) } : {}), ...(own ? { phone: fingerprint(c, own) } : {}) });
    o.onView(view);
  };
  const usable = () => {
    const phone = o.phone();
    return phone && !phone.signal.aborted && phone.active() && phone.enrolled() && phone.confirmRelay &&
      phone.tenantId === o.tenantId && phone.userId === o.userId && phone.credential?.()?.publicKey ? phone : null;
  };
  const end = () => {
    session?.end();
    session = null;
  };

  async function load(): Promise<void> {
    const mine = ++turn;
    end();
    host = null;
    if (!usable()) return show("noPhone");
    show("loading");
    try {
      const found = hostOf(await o.peers(), o.sessionId);
      const known = await pins.known(found);
      if (mine !== turn || closed) return;
      host = found;
      show(!usable() ? "noPhone" : known === "new" ? "ask" : known === "same" ? "ready" : "changed");
    } catch { if (mine === turn) show("failed"); }
  }

  function start() {
    const phone = usable();
    const credential = phone?.credential?.();
    if (!phone || !credential || !host) return show("noPhone");
    end();
    const kid = relayKid(credential.deviceId, credential.keyId);
    const sealed = new SealedPhone({
      sessionId: o.sessionId, crypto: c, host,
      me: { kid, sign: statement => phone.confirmRelay!(statement, phone.signal) },
      post: frame => frame.type === "sealed" ? o.post(frame, sending) : o.post(frame),
      onState: state => { if (session?.sealed === sealed) show(state); },
      onEvents: shown => {
        if (session?.sealed !== sealed) return;
        // Only content comes sealed; status and approval requests are read from the server's own frames.
        o.onEvents(sanitizeSessionEvents(shown.map(({ epoch, ctr, event }) => ({ ...event, sessionId: o.sessionId, ...places.get(`${epoch} ${ctr}`) })))
          .filter(event => isBaseSessionEvent(event) && event.type !== "status" && event.type !== "approval-request"));
      },
    });
    const gone = () => { if (session?.sealed === sealed) { end(); show("noPhone"); } };
    phone.signal.addEventListener("abort", gone);
    session = { phone, sealed, end() { phone.signal.removeEventListener("abort", gone); sealed.close(); } };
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
      if ((view.step === "locked" || view.step === "renewed" || view.step === "announced") && session) return session.sealed.join();
      return view.step === "failed" ? load() : Promise.resolve();
    },
    /** A page from the relay. Everything that is not sealed is left to the caller. */
    receive(raw: readonly unknown[] | undefined | null) {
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
    },
    /** The text of a readable approval request, or null while Yes must stay unavailable. */
    dialog(request: Pick<ApprovalRequestEvent, "actionId" | "kind" | "dialogText">): string | null {
      return view.step === "open" ? session?.sealed.dialog(request) ?? null : null;
    },
    async steer(message: string, how: Sending = {}) {
      if (view.step !== "open" || !session) throw new Error("Unavailable");
      sending = how;
      try { await session.sealed.steer({ message }); } finally { sending = {}; }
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
