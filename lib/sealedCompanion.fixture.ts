// Test only: a computer with the CLI's and desktop's own host engine
// (relay-sealed-host.fixture.ts is their file) behind a stand-in relay that
// keeps the server's contract, and a phone whose lasting key is a software key.
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import type { RelayKey } from "./phoneInstallation";
import type { SealedPeer } from "./relay-sealed-core";
import { SealedHost } from "./relay-sealed-host.fixture";
import { lastingKid } from "./relaySigner";
import { phoneCrypto } from "./sealedCompanion";

export const testCrypto = phoneCrypto(n => new Uint8Array(randomBytes(n)));

export function identity(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  return {
    kid, publicKey: "04" + Buffer.from(x!, "base64url").toString("hex") + Buffer.from(y!, "base64url").toString("hex"),
    sign: async (text: string) => sign("sha256", Buffer.from(text), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"),
  };
}

export function lastingPhone(owner: { userId: string; tenantId: string }) {
  const key = identity(lastingKid(randomUUID(), randomUUID()));
  const life = new AbortController();
  const signed: string[] = [];
  const relay: RelayKey = {
    tenantId: owner.tenantId, userId: owner.userId, kid: key.kid, publicKey: key.publicKey, signal: life.signal,
    sign: async input => { if (life.signal.aborted) throw new Error("gone"); signed.push(input); return key.sign(input); },
  };
  return { key, relay, signed, end: () => life.abort() };
}

export async function fakeComputer(sessionId: string, phones: SealedPeer[], receipts = false) {
  const me = identity(`executor.${randomUUID()}.hk1`);
  const events: Record<string, unknown>[] = [], commands: Record<string, unknown>[] = [], acted: Record<string, unknown>[] = [];
  const allowed = new Map<string, string>();
  const push = (e: object) => { events.push({ ...e, sessionId, seq: events.length + 1, ts: "2026-12-24T00:00:00Z" }); };
  const host = new SealedHost({
    sessionId, crypto: testCrypto, identity: me, post: async f => push(f), peers: async () => phones,
    allowed: kid => allowed.get(kid), onCommand: c => { acted.push(c); }, receipts,
  });
  await host.start();
  return {
    me, host, events, commands, acted, push, phones,
    /** The owner's Allow on the computer. */
    async allow(peer: SealedPeer) { allowed.set(peer.kid, peer.publicKey); await host.refresh(); },
    async take(command: Record<string, unknown>) {
      commands.push(command);
      if (String(command.type).startsWith("sealed")) await host.receive(command);
      else { host.readable(command); await new Promise(r => setImmediate(r)); } // the computer reads its phones before a Yes counts
    },
    page: (after = 0) => ({ events: events.slice(after), lastSeq: events.length, ended: false }),
    /** The server's answer to the login of `you`: the key it counts for that login, or null. */
    peers: (you?: SealedPeer) => ({ sessionId, host: { kid: me.kid, publicKey: me.publicKey }, phones, you: you && phones.some(p => p.kid === you.kid) ? you.kid : null }),
    async ask(actionId: string, text: string) { push(await host.approval(actionId, "shell.exec", text)); },
  };
}
