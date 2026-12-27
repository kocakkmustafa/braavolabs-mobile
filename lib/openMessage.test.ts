import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() } }));
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createOpenMessage, openMessage } from "./openMessage";

const disk = new Map<string, string>();
const storage = {
  getItem: vi.fn(async (k: string) => disk.get(k) ?? null),
  setItem: vi.fn(async (k: string, v: string) => { disk.set(k, v); }),
  removeItem: vi.fn(async (k: string) => { disk.delete(k); }),
};
const start = () => createOpenMessage(storage, true);
const settle = () => new Promise(resolve => setTimeout(resolve));
beforeEach(() => { disk.clear(); vi.clearAllMocks(); });

describe("a message without an answer when the app was killed", () => {
  it("is told at the next start, once, and only that one is open was stored", async () => {
    const app = start();
    app.set("steer", true);
    await settle();
    expect([...disk.values()]).toEqual(["1"]);
    const next = start();
    expect(await next.leftOpen()).toBe(true);
    next.told();
    await settle();
    expect(disk.size).toBe(0);
    expect(await start().leftOpen()).toBe(false);
  });

  it("an answered message leaves nothing, and another that still waits keeps it", async () => {
    const app = start();
    app.set("steer", true);
    app.set("thread", true);
    app.set("steer", false);
    await settle();
    expect(disk.size).toBe(1);
    app.set("thread", false);
    await settle();
    expect(disk.size).toBe(0);
  });

  it("a new message sent before the old one was told does not hide it, and stays marked after it", async () => {
    disk.set("braavolabs.openMessage.v1", "1");
    const app = start();
    app.set("steer", true);
    expect(await app.leftOpen()).toBe(true);
    app.told();
    await settle();
    expect(disk.size).toBe(1);
  });

  it("goes with the end of the session, also before it was read", async () => {
    disk.set("braavolabs.openMessage.v1", "1");
    const app = start();
    app.set("steer", true);
    app.forget();
    await settle();
    expect(disk.size).toBe(0);
    expect(await app.leftOpen()).toBe(false);
  });

  it("a storage that fails tells nothing and breaks nothing", async () => {
    storage.getItem.mockRejectedValueOnce(new Error("disk"));
    const app = start();
    expect(await app.leftOpen()).toBe(false);
    app.set("steer", true);
    await settle();
    expect(disk.size).toBe(1);
  });

  it("with the switch off nothing is read or written", async () => {
    openMessage.set("steer", true);
    expect(await openMessage.leftOpen()).toBe(false);
    openMessage.forget();
    await settle();
    for (const call of [AsyncStorage.getItem, AsyncStorage.setItem, AsyncStorage.removeItem]) expect(call).not.toHaveBeenCalled();
  });
});
