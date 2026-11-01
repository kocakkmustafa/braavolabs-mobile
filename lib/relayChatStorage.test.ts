import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
let failNext = false;
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (k: string) => {
      if (failNext) { failNext = false; throw new Error("disk"); }
      return mem.get(k) ?? null;
    }),
    setItem: vi.fn(async (k: string, v: string) => { mem.set(k, v); }),
    removeItem: vi.fn(async (k: string) => { mem.delete(k); }),
    multiRemove: vi.fn(async (ks: string[]) => { ks.forEach((k) => mem.delete(k)); }),
    getAllKeys: vi.fn(async () => [...mem.keys()]),
  },
}));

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

beforeEach(() => {
  mem.clear();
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
