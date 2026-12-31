import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
let failNext = false;
let failing = false; // until it is switched off
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (k: string) => {
      if (failing) throw new Error("disk");
      if (failNext) { failNext = false; throw new Error("disk"); }
      return mem.get(k) ?? null;
    }),
    setItem: vi.fn(async (k: string, v: string) => { mem.set(k, v); }),
    removeItem: vi.fn(async (k: string) => { mem.delete(k); }),
    multiRemove: vi.fn(async (ks: string[]) => { ks.forEach((k) => mem.delete(k)); }),
    getAllKeys: vi.fn(async () => [...mem.keys()]),
  },
}));

const vault = new Map<string, string>();
let locked = false;
const unlock = async () => { if (locked) throw new Error("locked"); };
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: async (k: string) => { await unlock(); return vault.get(k) ?? null; },
  setItem: async (k: string, v: string) => { await unlock(); vault.set(k, v); },
  removeItem: async (k: string) => { await unlock(); vault.delete(k); },
} }));
vi.mock("expo-crypto", async () => { const { randomBytes } = await import("node:crypto"); return { getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }; });

import {
  clearAllRelayChatHistory,
  clearSessionHistory,
  loadSeenFindingSeq,
  loadSentEntries,
  pruneSessionHistory,
  saveSeenFindingSeq,
  saveSentEntries,
} from "./relayChatStorage";
import { MAX_STORED_SENT, type LocalChatEntry } from "./relayChat";

const entry = (i: number): LocalChatEntry => ({ id: `u${i}`, text: `m${i}`, kind: "message", afterSeq: i, at: i });

beforeEach(async () => {
  locked = false;
  failing = false;
  await clearAllRelayChatHistory(); // also forgets the key this module holds
  mem.clear();
  vault.clear();
  failNext = false;
});

describe("relay chat device storage", () => {
  it("persists sent messages per session, capped", async () => {
    const many = Array.from({ length: MAX_STORED_SENT + 3 }, (_, i) => entry(i));
    await saveSentEntries("s1", many);
    await saveSentEntries("s2", [entry(1)]);
    const loaded = await loadSentEntries("s1");
    expect(loaded).toHaveLength(MAX_STORED_SENT);
    expect(loaded[0]!.id).toBe("u3");
    expect(await loadSentEntries("s2")).toEqual([entry(1)]);
    expect(await loadSentEntries("nope")).toEqual([]);
  });

  it("removes the key when saving an empty list, and clears a session", async () => {
    await saveSentEntries("s1", [entry(1)]);
    await saveSeenFindingSeq("s1", 9);
    await saveSentEntries("s1", []);
    expect([...mem.keys()].some((k) => k.includes("sent") && k.endsWith("s1"))).toBe(false);
    await clearSessionHistory("s1");
    expect(await loadSeenFindingSeq("s1")).toBeNull();
  });

  it("prunes sessions not kept, and clears everything on sign-out, leaving other keys", async () => {
    mem.set("braavolabs.locale", "tr");
    await saveSentEntries("live", [entry(1)]);
    await saveSentEntries("ended", [entry(2)]);
    await saveSeenFindingSeq("ended", 4);
    await pruneSessionHistory(new Set(["live"]));
    expect(await loadSentEntries("live")).toHaveLength(1);
    expect(await loadSentEntries("ended")).toEqual([]);
    expect(await loadSeenFindingSeq("ended")).toBeNull();
    await clearAllRelayChatHistory();
    expect([...mem.keys()]).toEqual(["braavolabs.locale"]);
  });

  it("never throws on storage failure", async () => {
    failNext = true;
    expect(await loadSentEntries("s1")).toEqual([]);
    failNext = true;
    expect(await loadSeenFindingSeq("s1")).toBeNull();
  });
});

describe("what the disk shows of a sent message", () => {
  const SECRET = "Umsatz 4711 für Gül 🙂";
  const said = (i: number): LocalChatEntry => ({ ...entry(i), text: SECRET });
  const OLD = "braavolabs.relayChat.sent.v1.";
  const disk = () => [...mem].flat().join("\n");
  const readable = () => ["Umsatz", "4711", "\"text\"", "\"kind\""].filter(part => disk().includes(part));
  /** The app after a restart: nothing in memory, the same disk and the same secure store. */
  const restart = async () => { vi.resetModules(); return import("./relayChatStorage"); };

  it("is nothing readable, and the next start reads it again", async () => {
    await saveSentEntries("s1", [said(1), said(2)]);
    expect(mem.size).toBe(1);
    expect(readable()).toEqual([]);
    expect(await (await restart()).loadSentEntries("s1")).toEqual([said(1), said(2)]);
    // The key is in the secure store only, and no two writes look the same.
    const [key] = [...vault.values()];
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(disk()).not.toContain(key);
    const before = disk();
    await saveSentEntries("s1", [said(1), said(2)]);
    expect(disk()).not.toBe(before);
  });

  it("messages of an earlier version are sealed when their chat opens, and at the start without that", async () => {
    mem.set(OLD + "s1", JSON.stringify([said(1)]));
    mem.set(OLD + "s2", JSON.stringify([said(2)]));
    mem.set(OLD + "s3", "not json: Umsatz");
    expect(await loadSentEntries("s1")).toEqual([said(1)]);
    expect(mem.has(OLD + "s1")).toBe(false);
    const m = await restart();
    await m.sealStoredChats();
    expect(readable()).toEqual([]);
    expect([...mem.keys()].filter(k => k.startsWith(OLD))).toEqual([]);
    expect(await m.loadSentEntries("s1")).toEqual([said(1)]);
    expect(await m.loadSentEntries("s2")).toEqual([said(2)]);
    expect(await m.loadSentEntries("s3")).toEqual([]);
  });

  it("both kinds of one chat become one list, each message once", async () => {
    await saveSentEntries("s1", [said(1), said(2)]);
    mem.set(OLD + "s1", JSON.stringify([said(2), said(3)]));
    expect((await loadSentEntries("s1")).map(e => e.id)).toEqual(["u1", "u2", "u3"]);
    expect(readable()).toEqual([]);
  });

  it("without the secure store nothing is written readable; what lay there is still shown, and sealed the next time", async () => {
    locked = true;
    await saveSentEntries("s1", [said(1)]);
    expect(mem.size).toBe(0);
    mem.set(OLD + "s2", JSON.stringify([said(2)]));
    await (await restart()).sealStoredChats();
    const m = await restart();
    expect(await m.loadSentEntries("s2")).toEqual([said(2)]);
    locked = false;
    await m.saveSentEntries("s1", [said(1)]);
    expect(await m.loadSentEntries("s2")).toEqual([said(2)]);
    expect(readable()).toEqual([]);
    expect(await m.loadSentEntries("s1")).toEqual([said(1)]);
  });

  describe.each([["the secure store", () => { locked = true; }, () => { locked = false; }], ["the disk", () => { failing = true; }, () => { failing = false; }]] as const)("%s does not answer when a chat opens", (_what, fail, recover) => {
    const settle = () => new Promise(r => setTimeout(r, 5));
    const ids = (entries: LocalChatEntry[]) => entries.map(e => e.id);

    it("what is stored stays, and comes back with the next message", async () => {
      await saveSentEntries("s1", [said(1), said(2)]);
      const m = await restart();
      fail();
      await m.hydrateSent("s1");
      expect(m.isSentHydrated("s1")).toBe(true); // The screen is not held up by it.
      m.updateSent("s1", prev => [...prev, said(3)]); // Still no answer: nothing is written.
      await settle();
      expect(ids(m.getSent("s1"))).toEqual(["u3"]);
      recover();
      expect(ids(await loadSentEntries("s1"))).toEqual(["u1", "u2"]);
      m.updateSent("s1", prev => [...prev, said(4)]);
      m.updateSent("s1", prev => prev.map(e => e.id === "u3" ? { ...e, failed: true } : e));
      await settle();
      expect(ids(m.getSent("s1"))).toEqual(["u1", "u2", "u3", "u4"]);
      expect(await (await restart()).loadSentEntries("s1")).toEqual([said(1), said(2), { ...said(3), failed: true }, said(4)]);
    });

    it("a change of nothing reads it again too", async () => {
      await saveSentEntries("s1", [said(1)]);
      const m = await restart();
      fail();
      await m.hydrateSent("s1");
      recover();
      m.updateSent("s1", prev => prev);
      await settle();
      expect(ids(m.getSent("s1"))).toEqual(["u1"]);
    });

    it("the next visit reads it again; after that it is written as always", async () => {
      await saveSentEntries("s1", [said(1)]);
      const m = await restart();
      fail();
      await m.hydrateSent("s1");
      recover();
      await m.hydrateSent("s1");
      expect(ids(m.getSent("s1"))).toEqual(["u1"]);
      m.updateSent("s1", () => []);
      await settle();
      expect(await loadSentEntries("s1")).toEqual([]);
    });

    it("signed out meanwhile: nothing comes back", async () => {
      await saveSentEntries("s1", [said(1)]);
      const m = await restart();
      fail();
      await m.hydrateSent("s1");
      recover();
      m.updateSent("s1", prev => [...prev, said(2)]);
      await m.forgetAllSessions();
      await settle();
      expect(m.getSent("s1")).toEqual([]);
      expect(mem.size).toBe(0);
    });
  });

  it("only the older form could be read: it is shown, and the sealed messages stay", async () => {
    await saveSentEntries("s1", [said(1)]);
    mem.set(OLD + "s1", JSON.stringify([said(2)]));
    const m = await restart();
    locked = true;
    await m.hydrateSent("s1");
    expect(m.getSent("s1").map(e => e.id)).toEqual(["u2"]);
    locked = false;
    m.updateSent("s1", prev => [...prev, said(3)]);
    await new Promise(r => setTimeout(r, 5));
    expect((await loadSentEntries("s1")).map(e => e.id)).toEqual(["u1", "u2", "u3"]);
    expect(readable()).toEqual([]);
  });

  it("a changed text, one from another chat and one of a key that is gone are not shown", async () => {
    await saveSentEntries("s1", [said(1)]);
    const [name, value] = [...mem][0]!;
    mem.set(name.replace("s1", "s2"), value);
    expect(await loadSentEntries("s2")).toEqual([]);
    mem.set(name, value.slice(0, -2) + (value.at(-2) === "A" ? "BA" : "AA"));
    expect(await loadSentEntries("s1")).toEqual([]);
    for (const broken of ["", ".", "x", "x.y", "[]", value + ".x"]) {
      mem.set(name, broken);
      expect(await loadSentEntries("s1"), broken).toEqual([]);
    }
    mem.set(name, value);
    vault.clear();
    expect(await (await restart()).loadSentEntries("s1")).toEqual([]);
  });

  it("sign-out takes the messages of both kinds and the key, also those just being written", async () => {
    mem.set(OLD + "s2", JSON.stringify([said(2)]));
    const writing = saveSentEntries("s1", [said(1)]);
    await Promise.all([writing, clearAllRelayChatHistory()]);
    expect([...mem.keys(), ...vault.keys()]).toEqual([]);
    // The next account gets its own key.
    await saveSentEntries("s1", [said(1)]);
    expect(vault.size).toBe(1);
    expect(await (await restart()).loadSentEntries("s1")).toEqual([said(1)]);
  });

  it("a chat still loading at sign-out does not come back", async () => {
    const m = await restart();
    await m.saveSentEntries("s1", [said(1)]);
    const [loading] = [m.hydrateSent("s1")];
    await m.forgetAllSessions();
    await loading;
    expect(m.getSent("s1")).toEqual([]);
    expect(m.isSentHydrated("s1")).toBe(false);
    expect([...mem.keys()]).toEqual([]);
  });
});

describe("how often a chat is written", () => {
  const marked = (i: number): LocalChatEntry => ({ ...entry(i), sending: true });
  const NAME = "braavolabs.relayChat.sent.v2.s1";
  let m: typeof import("./relayChatStorage");
  const run = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const onDisk = async () => (await m.loadSentEntries("s1")).map(e => `${e.id}${e.sending ? "+sending" : ""}${e.failed ? "+failed" : ""}`);
  const unmark = (list: LocalChatEntry[]) => list.map(({ sending: _sending, ...e }) => e);

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    m = await import("./relayChatStorage");
    await m.hydrateSent("s1");
  });
  afterEach(() => { vi.useRealTimers(); });

  const sent = async (...list: LocalChatEntry[]) => { m.updateSent("s1", prev => [...prev, ...list]); await run(); };

  it("a new, a removed and a failed message are written at once", async () => {
    await sent(entry(1));
    expect(await onDisk()).toEqual(["u1"]);
    await sent(entry(2));
    expect(await onDisk()).toEqual(["u1", "u2"]);
    m.updateSent("s1", prev => prev.map(e => e.id === "u2" ? { ...e, failed: true } : e));
    await run();
    expect(await onDisk()).toEqual(["u1", "u2+failed"]);
    m.updateSent("s1", prev => prev.filter(e => e.id !== "u1"));
    await run();
    expect(await onDisk()).toEqual(["u2+failed"]);
  });

  it("in a full chat a new message is written at once, though the list is no longer", async () => {
    await sent(...Array.from({ length: MAX_STORED_SENT }, (_, i) => entry(i)));
    await sent(entry(MAX_STORED_SENT));
    const stored = await onDisk();
    expect(stored).toHaveLength(MAX_STORED_SENT);
    expect(stored.at(-1)).toBe(`u${MAX_STORED_SENT}`);
  });

  it("marks changed after a gathered write are written too", async () => {
    await sent(marked(1), marked(2));
    m.updateSent("s1", prev => [unmark(prev)[0]!, prev[1]!]);
    await run(2_000);
    expect(await onDisk()).toEqual(["u1", "u2+sending"]);
    m.updateSent("s1", unmark);
    await run(2_000);
    expect(await onDisk()).toEqual(["u1", "u2"]);
  });

  it("another session being gone does not drop what waits", async () => {
    await sent(marked(1));
    m.updateSent("s1", unmark);
    await m.pruneSessionHistory(new Set(["s1"]));
    await run(2_000);
    expect(await onDisk()).toEqual(["u1"]);
  });

  it("changes of marks are gathered into one later write", async () => {
    await sent(marked(1), marked(2), marked(3));
    const before = mem.get(NAME);
    const upTo = (n: number) => m.updateSent("s1", prev => prev.map((e, i) => i < n ? unmark([e])[0]! : e));
    upTo(1);
    await run(500);
    upTo(2);
    await run(500);
    upTo(3);
    await run(999);
    expect(mem.get(NAME)).toBe(before);
    expect(m.getSent("s1").some(e => e.sending)).toBe(false); // The screen has it at once.
    await run(1);
    expect(await onDisk()).toEqual(["u1", "u2", "u3"]);
    const written = mem.get(NAME);
    await run(10_000);
    expect(mem.get(NAME)).toBe(written); // Once for all three.
  });

  it("a change of nothing writes nothing", async () => {
    await sent(entry(1));
    const before = mem.get(NAME);
    m.updateSent("s1", prev => prev);
    await run(10_000);
    expect(mem.get(NAME)).toBe(before);
  });

  it("leaving the app writes what waits, and while away nothing waits", async () => {
    await sent(marked(1), marked(2));
    m.updateSent("s1", prev => [unmark(prev)[0]!, prev[1]!]);
    m.setSentAppActive(false);
    await run();
    expect(await onDisk()).toEqual(["u1", "u2+sending"]);
    m.updateSent("s1", unmark);
    await run();
    expect(await onDisk()).toEqual(["u1", "u2"]);
    m.setSentAppActive(true);
    const before = mem.get(NAME);
    m.updateSent("s1", prev => prev.map(e => ({ ...e, sending: true as const })));
    await run();
    expect(mem.get(NAME)).toBe(before);
  });

  it.each([
    ["the session is forgotten", () => m.forgetSession("s1")],
    ["the session is gone", () => m.pruneSessionHistory(new Set())],
    ["of sign-out", () => m.forgetAllSessions()],
  ])("nothing that waits comes back after %s", async (_why, end) => {
    await sent(marked(1));
    m.updateSent("s1", unmark);
    await end();
    await run(10_000);
    expect([...mem.keys()]).toEqual([]);
  });
});

describe("shared sent-message mirror", () => {
  it("hydrates once, merges entries added before the load, writes through, and forgets", async () => {
    const m = await import("./relayChatStorage");
    await saveSentEntries("h1", [entry(1)]);
    const seen: string[] = [];
    const off = m.subscribeSent((id) => seen.push(id));
    m.updateSent("h1", (prev) => [...prev, entry(5)]); // before hydration
    expect(m.isSentHydrated("h1")).toBe(false);
    await m.hydrateSent("h1");
    expect(m.getSent("h1").map((e) => e.id)).toEqual(["u1", "u5"]);
    await new Promise((r) => setTimeout(r, 0));
    // The pre-hydration add never overwrote stored history; hydration wrote the merge.
    expect((await loadSentEntries("h1")).map((e) => e.id)).toEqual(["u1", "u5"]);
    m.updateSent("h1", (prev) => [...prev, entry(7)]);
    await new Promise((r) => setTimeout(r, 0));
    expect((await loadSentEntries("h1")).map((e) => e.id)).toEqual(["u1", "u5", "u7"]);
    await m.forgetSession("h1");
    expect(m.getSent("h1")).toEqual([]);
    expect(await loadSentEntries("h1")).toEqual([]);
    expect(seen.length).toBeGreaterThanOrEqual(4);
    off();
  });

  it("forgets every session on sign-out", async () => {
    const m = await import("./relayChatStorage");
    await m.hydrateSent("x1");
    await m.hydrateSent("x2");
    m.updateSent("x1", () => [entry(1)]);
    m.updateSent("x2", () => [entry(2)]);
    await new Promise((r) => setTimeout(r, 0));
    await m.forgetAllSessions();
    expect(m.getSent("x1")).toEqual([]);
    expect([...mem.keys()].filter((k) => k.includes("relayChat"))).toEqual([]);
  });
});
