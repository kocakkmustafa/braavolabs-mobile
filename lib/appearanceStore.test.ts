import { describe, expect, it, vi } from "vitest";
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { createAppearanceStore, APPEARANCE_KEY, APPEARANCE_READ_TIMEOUT_MS } from "./appearanceStore";

describe("device appearance preference", () => {
  it("keeps initial presentation pending until the preference is known", async () => {
    let resolve!: (value: string) => void;
    const store = createAppearanceStore({ getItem: () => new Promise((r) => { resolve = r; }), setItem: async () => {} });
    const reading = store.getState().hydrate();
    expect(store.getState().hydrated).toBe(false);
    resolve("dark");
    await reading;
    expect(store.getState()).toMatchObject({ hydrated: true, preference: "dark" });
  });
  it("releases launch if native storage never responds and ignores its late value", async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (value: string) => void;
      const store = createAppearanceStore({ getItem: () => new Promise((r) => { resolve = r; }), setItem: async () => {} });
      const reading = store.getState().hydrate();
      await vi.advanceTimersByTimeAsync(APPEARANCE_READ_TIMEOUT_MS);
      await reading;
      expect(store.getState()).toMatchObject({ hydrated: true, preference: "system" });
      resolve("dark");
      await Promise.resolve();
      expect(store.getState().preference).toBe("system");
    } finally { vi.useRealTimers(); }
  });
  it("rehydrates a valid preference without auth storage", async () => {
    const storage = { getItem: vi.fn().mockResolvedValue("light"), setItem: vi.fn() };
    const store = createAppearanceStore(storage);
    await store.getState().hydrate();
    expect(store.getState().preference).toBe("light");
    expect(storage.getItem).toHaveBeenCalledWith(APPEARANCE_KEY);
    expect(store.getState().hydrated).toBe(true);
  });
  it.each([null, "invalid", '{"token":"never read"}'])("ignores invalid stored data %s", async (value) => {
    const store = createAppearanceStore({ getItem: async () => value, setItem: async () => {} });
    await store.getState().hydrate();
    expect(store.getState().preference).toBe("system");
  });
  it("remains usable when storage fails", async () => {
    const store = createAppearanceStore({ getItem: async () => { throw Error("unavailable"); }, setItem: async () => { throw Error("unavailable"); } });
    await store.getState().hydrate();
    await store.getState().setPreference("light");
    expect(store.getState()).toMatchObject({ hydrated: true, preference: "light" });
  });
  it("does not overwrite a user choice with a late disk read", async () => {
    let resolve!: (value: string) => void;
    const store = createAppearanceStore({ getItem: () => new Promise((r) => { resolve = r; }), setItem: async () => {} });
    const reading = store.getState().hydrate();
    await store.getState().setPreference("light");
    resolve("dark");
    await reading;
    expect(store.getState().preference).toBe("light");
  });
  it("serializes rapid changes so disk finishes on the last choice", async () => {
    const writes: string[] = [];
    const store = createAppearanceStore({ getItem: async () => null, setItem: async (_key, value) => { writes.push(value); } });
    await Promise.all([store.getState().setPreference("light"), store.getState().setPreference("dark"), store.getState().setPreference("system")]);
    expect(writes).toEqual(["light", "dark", "system"]);
    expect(store.getState().preference).toBe("system");
  });
  it("exposes a failed save without reverting the current appearance", async () => {
    const store = createAppearanceStore({ getItem: async () => null, setItem: async () => { throw Error("unavailable"); } });
    await store.getState().setPreference("light");
    expect(store.getState()).toMatchObject({ preference: "light", persistenceFailed: true });
  });
  it("does not let an older write failure label the newer successful choice as failed", async () => {
    let fail!: (e: Error) => void;
    const setItem = vi.fn().mockImplementationOnce(() => new Promise((_ok, reject) => { fail = reject; })).mockResolvedValue(undefined);
    const store = createAppearanceStore({ getItem: async () => null, setItem });
    const first = store.getState().setPreference("light"); await Promise.resolve();
    const second = store.getState().setPreference("dark"); fail(new Error("late old failure"));
    await Promise.all([first, second]);
    expect(store.getState()).toMatchObject({ preference: "dark", persistenceFailed: false });
    expect(setItem.mock.calls.map(call => call[1])).toEqual(["light", "dark"]);
  });
});
