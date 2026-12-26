import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import type { RelaySignal, SessionEvent } from "./companion";
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { eventMac, fingerprint, open, seal, wrapFor, type SealedFrame } from "./relay-sealed-core";
import { createSealedCompanion, decodeText, encodeText, readableInSealed, sealedSessions, type SealedStep, type SealedView } from "./sealedCompanion";
import { fakeComputer, identity, lastingPhone, testCrypto as c } from "./sealedCompanion.fixture";

const owner = { userId: "user", tenantId: "tenant", generation: 1 };
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };
const closing: { close(): void }[] = [];
afterEach(() => { closing.splice(0).forEach(o => o.close()); setLocale("en", { persist: false }); });

async function setup(items = new Map<string, string>(), receipts = false) {
  const sessionId = `sess_${randomUUID()}`;
  const phone = lastingPhone(owner);
  const now = { phone: phone as ReturnType<typeof lastingPhone> | null, peers: null as unknown, refuse: false, withheld: false };
  const computer = await fakeComputer(sessionId, [phone.key], receipts);
  const store = { getItem: async (k: string) => items.get(k) ?? null, setItem: async (k: string, v: string) => { items.set(k, v); } };
  const signals: RelaySignal[] = [];
  const seen: SessionEvent[] = [], steps: SealedStep[] = [];
  const counted: [string, boolean][] = [], taps: unknown[] = [];
  const companion = createSealedCompanion({
    sessionId, ...owner, crypto: c, store, phone: async () => now.phone?.relay ?? null,
    peers: async () => now.peers ?? computer.peers(now.phone?.key),
    counted: (kid, yes) => { counted.push([kid, yes]); },
    post: async (frame, _sending, tapped) => {
      if (frame.type === "sealed-key") taps.push(tapped);
      if (now.refuse) throw new Error("409");
      await computer.take(frame as unknown as Record<string, unknown>);
    },
    onEvents: e => { seen.push(...e); }, onSignals: s => { signals.push(...s); }, onView: v => { steps.push(v.step); },
  });
  closing.push(companion, { close: () => computer.host.stop() });
  let after = 0;
  const poll = async () => {
    const page = computer.page(after);
    after = page.lastSeq;
    // While the server keeps sealed frames back it gives the rest and says so.
    if (companion.receive(now.withheld ? page.events.filter(e => !String(e.type).startsWith("sealed")) : page.events, now.withheld)) after = 0;
    await settle();
  };
  return { sessionId, phone, now, computer, companion, items, seen, signals, steps, counted, taps, poll, view: (): SealedView => companion.view(),
    texts: () => seen.map(e => (e as { summary?: string }).summary) };
}

it("makes the platform contract's bytes with the phone's own primitives", () => {
  const v = JSON.parse(readFileSync(join(__dirname, "sealed-v1.fixture.json"), "utf8"));
  const { sessionId: S, epoch: E, hostKeyId: H, phoneKeyId: P, authenticatedEvent: a } = v;
  const bytes = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
  expect(wrapFor(c, bytes(v.kekHex), bytes(v.contentKeyHex), E, H, P, new Uint8Array(12).fill(4))).toEqual(v.hostKeyFrame.wraps[0]);
  expect(seal(c, bytes(v.commandKdfHex), S, "commands", E, P, 1, v.command, new Uint8Array(12).fill(6))).toEqual(v.commandFrame);
  expect(eventMac(c, bytes(a.eventMacHkdfHex), new Uint8Array(Buffer.from(a.digest, "base64url")))).toBe(a.mac);
  expect(open(c, bytes(v.contentKeyHex), S, "events", a.frame as SealedFrame)).toEqual({ p: JSON.stringify(a.inner), m: { [P]: a.mac } });
});

it("codes text like the platform codec and refuses malformed bytes", () => {
  for (const text of ["", "ascii", "ığüşöç", "漢字 नमस्ते مرحبا", "😀 end", "x".repeat(20_000) + "é"]) {
    expect(encodeText(text)).toEqual(new Uint8Array(Buffer.from(text)));
    expect(decodeText(encodeText(text))).toBe(text);
  }
  expect(encodeText("a\ud800b")).toEqual(new Uint8Array(new TextEncoder().encode("a\ud800b")));
  const strict = (bytes: Uint8Array) => { try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; } };
  const ours = (bytes: Uint8Array) => { try { return decodeText(bytes); } catch { return null; } };
  for (const bad of [[0x80], [0xc0, 0x80], [0xc3], [0xe2, 0x82], [0xed, 0xa0, 0x80], [0xf5, 0x80, 0x80, 0x80], [0xff], [0xc3, 0x41], [0xf4, 0x90, 0x80, 0x80]])
    expect(ours(Uint8Array.from(bad)), String(bad)).toBeNull();
  for (let i = 0; i < 500; i++) {
    const bytes = new Uint8Array(randomBytes(1 + (i % 6)));
    expect(ours(bytes)).toBe(strict(bytes));
  }
});

it("asks about a new computer, joins after both sides allowed, then text, message and Yes pass", async () => {
  const f = await setup();
  await f.computer.host.event({ type: "agent-turn", summary: "before the phone" });
  await f.poll();
  await f.companion.load();
  expect(f.view()).toEqual({ step: "ask", computer: fingerprint(c, f.computer.me.publicKey), phone: fingerprint(c, f.phone.key.publicKey) });
  f.companion.open(); // only the owner's comparison leads on
  expect(f.view().step).toBe("ask");
  expect(f.phone.signed).toEqual([]);
  await f.companion.allow();
  await settle();
  expect(f.view().step).toBe("announced");
  expect(f.phone.signed).toHaveLength(1);
  await f.poll();
  expect(f.seen).toEqual([]);
  await expect(f.companion.steer("early")).rejects.toThrow();
  await f.computer.allow(f.phone.key);
  await f.poll();
  expect(f.view().step).toBe("open");
  expect(f.texts()).toEqual(["before the phone"]);
  // The event keeps the place it had in the relay's own order.
  expect(f.seen[0]).toMatchObject({ seq: f.computer.events.findIndex(e => e.type === "sealed") + 1, sessionId: f.sessionId });
  await f.computer.host.event({ type: "output", textB64: "aGk=" });
  await f.computer.host.event({ type: "status", state: "ended" }); // lifecycle never comes sealed
  await f.computer.ask("act-1", "Run the private command?");
  const request = f.computer.events.at(-1) as never;
  expect(f.companion.dialog(request)).toBeNull(); // not on this phone yet
  await f.poll();
  expect(f.seen.map(e => e.type)).toEqual(["agent-turn", "output"]);
  expect(f.companion.dialog(request)).toBe("Run the private command?");
  expect(f.companion.dialog({ ...(request as object), kind: "other" } as never)).toBeNull();
  await f.companion.steer("private answer");
  await f.companion.approve("act-1");
  await expect(f.companion.approve("act-2")).rejects.toThrow();
  expect(f.computer.acted).toEqual([{ type: "steer", message: "private answer" }]);
  await f.computer.take({ type: "approve", actionId: "act-1" });
  expect(f.computer.acted.at(-1)).toEqual({ type: "approve", actionId: "act-1" });
  expect(JSON.stringify([f.computer.events, f.computer.commands])).not.toMatch(/private/i);
});

it("remembers the computer for this account only, and refuses another key under its name", async () => {
  const f = await setup();
  await f.companion.load();
  await f.companion.allow();
  await f.companion.load();
  expect(f.view().step).toBe("ready");
  const stranger = identity(f.computer.me.kid);
  f.now.peers = { ...f.computer.peers(f.phone.key), host: { kid: stranger.kid, publicKey: stranger.publicKey } };
  await f.companion.load();
  expect(f.view().step).toBe("changed");
  await f.companion.allow();
  f.companion.open();
  await settle();
  expect(f.view().step).toBe("changed");
  expect([...f.items.keys()]).toEqual([expect.stringMatching(/^bv\.relay\.computer\.[0-9a-f]{32}$/)]);
  const other = createSealedCompanion({ sessionId: f.sessionId, ...owner, tenantId: "other", crypto: c,
    store: { getItem: async k => f.items.get(k) ?? null, setItem: async () => {} }, phone: async () => ({ ...f.phone.relay, tenantId: "other" }),
    peers: async () => f.computer.peers(f.phone.key), post: async () => {}, onEvents: () => {}, onView: () => {} });
  closing.push(other);
  await other.load();
  expect(other.view().step).toBe("ask");
});

it("refuses instead of asking again when the stored computer is damaged", async () => {
  const f = await setup();
  await f.companion.load();
  await f.companion.allow();
  f.items.set([...f.items.keys()][0]!, "{");
  await f.companion.load();
  expect(f.view().step).toBe("changed");
});

it("never uses an answer that is not this session's computer", async () => {
  const f = await setup();
  const { me } = f.computer;
  for (const peers of ["nothing", {}, { ...f.computer.peers(), sessionId: "sess_other" }, { sessionId: f.sessionId, host: { kid: f.phone.key.kid, publicKey: me.publicKey } },
    { sessionId: f.sessionId, host: { kid: me.kid, publicKey: "04ab" } }, { sessionId: f.sessionId, host: { kid: me.kid + ".x", publicKey: me.publicKey } }]) {
    f.now.peers = peers;
    await f.companion.load();
    expect(f.view().step).toBe("failed");
  }
  expect(f.phone.signed).toEqual([]);
});

it("without a lasting key nothing is asked; when the key goes, the session closes; a new one joins again", async () => {
  const f = await setup();
  f.now.phone = null;
  await f.companion.load();
  expect(f.view()).toEqual({ step: "noPhone" });
  f.now.phone = f.phone;
  await f.companion.load();
  await f.companion.allow();
  await f.poll();
  await f.computer.allow(f.phone.key);
  await f.computer.host.event({ type: "agent-turn", summary: "one" });
  await f.poll();
  expect(f.view().step).toBe("open");
  f.phone.end();
  expect(f.view().step).toBe("noPhone");
  await expect(f.companion.steer("late")).rejects.toThrow();
  const next = lastingPhone(owner);
  f.computer.phones.push(next.key);
  f.now.phone = next;
  await f.companion.load();
  expect(f.view().step).toBe("ready");
  f.companion.open();
  await settle();
  await f.computer.allow(next.key);
  await f.poll();
  expect(f.view().step).toBe("open");
  expect(f.texts()).toEqual(["one", "one"]); // same place, so the screen shows it once
  expect(new Set(f.seen.map(e => e.seq)).size).toBe(1);
});

it("offers another try after a refused join, without a second signature", async () => {
  const f = await setup();
  await f.companion.load();
  await f.poll();
  f.now.refuse = true;
  await f.companion.allow();
  await settle();
  expect(f.view().step).toBe("locked");
  f.now.refuse = false;
  await f.companion.retry();
  expect(f.view().step).toBe("announced");
  expect(f.phone.signed).toHaveLength(1);
  expect(f.taps).toEqual([true, true]); // both follow a tap, so both may ask about offline mode
});

it("a refused join is tried again by itself at the computer's next key, and that one is no tap", async () => {
  const f = await setup();
  await f.companion.load();
  await f.poll();
  f.now.refuse = true;
  await f.companion.allow();
  await settle();
  expect(f.view().step).toBe("locked");
  f.now.refuse = false;
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60_000); // the computer changes its key
  await f.computer.host.refresh();
  now.mockRestore();
  await f.poll();
  expect(f.view().step).toBe("announced");
  expect(f.taps).toEqual([true, false]);
});

it("old keys in the buffer are skipped; the first join is a tap, and a new key of the computer later needs none", async () => {
  const f = await setup();
  const rotate = async () => { // a phone that leaves the server's list starts a new epoch
    const extra = lastingPhone(owner);
    f.computer.phones.push(extra.key);
    await f.computer.allow(extra.key);
    const join = createSealedCompanion({ sessionId: f.sessionId, ...owner, crypto: c, store: { getItem: async () => null, setItem: async () => {} },
      phone: async () => extra.relay, peers: async () => f.computer.peers(extra.key), post: async frame => f.computer.take(frame as never), onEvents: () => {}, onView: () => {} });
    closing.push(join);
    await join.load();
    join.receive(f.computer.events);
    await join.allow();
    await settle();
    f.computer.phones.pop();
    await f.computer.host.refresh();
  };
  await rotate();
  await rotate();
  expect(new Set(f.computer.events.filter(e => e.type === "sealed-key").map(e => e.epoch)).size).toBe(3);
  await f.poll();
  await f.companion.load();
  await f.companion.allow();
  await settle();
  expect(f.phone.signed).toHaveLength(1);
  await f.computer.allow(f.phone.key);
  await f.poll();
  expect(f.view().step).toBe("open");
  await rotate();
  await f.poll();
  expect(f.phone.signed).toHaveLength(2);
  expect(f.view().step).toBe("announced"); // until the computer's answer is read, nothing is sent under the old key
  await expect(f.companion.steer("old key")).rejects.toThrow();
  await f.poll();
  expect(f.view().step).toBe("open");
  expect(f.phone.signed).toHaveLength(2);
});

it("a join long after the tap is no tap any more", async () => {
  const f = await setup();
  await f.companion.load();
  const now = vi.spyOn(Date, "now");
  await f.companion.allow(); // the computer's key frame has not been read yet
  now.mockReturnValue(Date.now() + 20 * 60_000);
  await f.poll();
  now.mockRestore();
  expect(f.taps).toEqual([false]);
});

it("a key of another account or workspace is no key of this session", async () => {
  const f = await setup();
  for (const other of [{ tenantId: "other" }, { userId: "other" }]) {
    f.now.phone = { ...f.phone, relay: { ...f.phone.relay, ...other } };
    await f.companion.load();
    expect(f.view()).toEqual({ step: "noPhone" });
  }
});

it("a phone the server does not count is told to connect again, and a server from before lasting keys to be too old; nothing is signed", async () => {
  const f = await setup();
  await f.companion.load();
  expect(f.counted).toEqual([[f.phone.key.kid, true]]);
  f.computer.phones.length = 0; // removed, or signed out elsewhere
  await f.companion.load();
  expect(f.view().step).toBe("reconnect");
  expect(f.counted.at(-1)).toEqual([f.phone.key.kid, false]);
  const { you: _, ...old } = f.computer.peers(f.phone.key);
  f.now.peers = old;
  await f.companion.retry();
  expect(f.view().step).toBe("oldServer");
  expect(f.counted).toHaveLength(2); // it said nothing about the key
  await f.companion.allow();
  f.companion.open();
  await settle();
  // Another key than this phone's own is not this phone.
  f.now.peers = { ...old, you: identity(`phone.${randomUUID()}.${randomUUID()}`).kid };
  await f.companion.retry();
  expect(f.view().step).toBe("reconnect");
  expect(f.phone.signed).toEqual([]);
  expect(f.computer.commands).toEqual([]);
});

it("when the server keeps the frames back the session closes at once; once connected again it is read from the start", async () => {
  const f = await setup();
  await f.companion.load();
  await f.companion.allow();
  await f.poll();
  await f.computer.allow(f.phone.key);
  await f.computer.host.event({ type: "agent-turn", summary: "one" });
  await f.poll();
  expect(f.view().step).toBe("open");
  f.now.withheld = true;
  await f.computer.host.event({ type: "agent-turn", summary: "two" });
  await f.poll();
  expect(f.view().step).toBe("reconnect");
  expect(f.counted.at(-1)).toEqual([f.phone.key.kid, false]);
  await expect(f.companion.steer("late")).rejects.toThrow();
  expect(f.texts()).toEqual(["one"]);
  const next = lastingPhone(owner);
  f.computer.phones.push(next.key);
  await f.computer.allow(next.key);
  f.now.phone = next;
  f.now.withheld = false;
  await f.poll(); // over: this page is dropped, and the next one starts at 0
  expect(f.view().step).toBe("ready");
  f.companion.open();
  await f.poll();
  await f.poll();
  expect(f.view().step).toBe("open");
  expect(new Set(f.texts())).toEqual(new Set(["one", "two"]));
});

it("remembers sealed sessions per account, the newest forty", async () => {
  const items = new Map<string, string>();
  const store = { getItem: async (k: string) => items.get(k) ?? null, setItem: async (k: string, v: string) => { items.set(k, v); } };
  const mine = sealedSessions(store, owner);
  for (let i = 0; i < 45; i++) await mine.add("sess_" + i);
  await mine.add("sess_44");
  expect([await mine.has("sess_44"), await mine.has("sess_5"), await mine.has("sess_4"), await mine.has("sess_x")]).toEqual([true, true, false, false]);
  expect(await sealedSessions(store, { ...owner, tenantId: "other" }).has("sess_44")).toBe(false);
  expect([...items.values()][0]!.length).toBeLessThan(2000);
});

it("receipts travel sealed: ids out, answers in, and nothing of it is readable for the server (MOB-07)", async () => {
  const f = await setup(undefined, true);
  await f.companion.load();
  await f.companion.allow();
  await f.poll();
  await f.computer.allow(f.phone.key);
  await f.poll();
  expect(f.view().step).toBe("open");
  await f.computer.host.event({ type: "turn", turnId: "turn-1" });
  await f.poll();
  const commandId = randomUUID();
  await f.companion.steer("hello", {}, { commandId, turnId: "turn-1" });
  expect(f.computer.acted).toEqual([{ type: "steer", message: "hello", commandId, turnId: "turn-1" }]);
  await f.computer.host.event({ type: "command-receipt", commandId, outcome: "written", turnId: "turn-1" });
  await f.computer.host.event({ type: "turn", turnId: null });
  await f.poll();
  expect(f.signals).toEqual([
    expect.objectContaining({ type: "turn", turnId: "turn-1" }),
    expect.objectContaining({ type: "command-receipt", commandId, outcome: "written" }),
    expect.objectContaining({ type: "turn", turnId: null }),
  ]);
  expect(f.seen).toEqual([]);
  const wire = JSON.stringify([f.computer.events, f.computer.commands]);
  for (const told of [commandId, "turn-1", "written"]) expect(wire).not.toContain(told);
  // Not even the length says which of them went by.
  const lengths = f.computer.events.filter(e => e.type === "sealed").slice(-3).map(e => String(e.ct).length);
  expect(lengths[0]).toBeGreaterThan(400);
  expect(new Set(lengths).size).toBe(1);
});

it("drops readable content of a sealed session", () => {
  const at = { sessionId: "s", seq: 1, ts: "" };
  expect(([{ ...at, type: "status", state: "idle" }, { ...at, type: "approval-request", actionId: "a", kind: "k", dialogText: "d" },
    { ...at, type: "agent-turn", summary: "x" }, { ...at, type: "audit", summary: "x" }, { ...at, type: "output", textB64: "" }] as SessionEvent[])
    .filter(readableInSealed).map(e => e.type)).toEqual(["status", "approval-request"]);
});

it("has every text in every language", () => {
  const names = ["title", "noPhone", "ask", "changed", "ready", "waiting", "announced", "locked", "failed", "computer", "phone", "match", "sign", "noText", "reconnect", "oldServer", "notPrivate"];
  const titles = new Set<string>();
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    for (const name of names) expect(t(`sealed.${name}`)).not.toBe(`sealed.${name}`);
    titles.add(t("sealed.title"));
  }
  expect(titles.size).toBe(SUPPORTED_LOCALES.length);
});
