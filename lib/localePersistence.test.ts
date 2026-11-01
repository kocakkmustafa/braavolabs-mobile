import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import storage from "@react-native-async-storage/async-storage";
let i18n: typeof import("./i18n");
beforeEach(async () => { vi.resetModules(); vi.mocked(storage.setItem).mockReset().mockResolvedValue(undefined); i18n = await import("./i18n"); });
afterEach(() => vi.restoreAllMocks());
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
it("persists rapid locale choices in order and leaves the last selected language on disk", async () => {
  let resolve!: () => void;
  vi.mocked(storage.setItem).mockImplementationOnce(() => new Promise<void>(ok => { resolve = ok; }));
  i18n.setLocale("ar"); await settle(); i18n.setLocale("ja");
  expect(storage.setItem).toHaveBeenCalledTimes(1); expect(i18n.getLocale()).toBe("ja");
  resolve(); await settle();
  expect(vi.mocked(storage.setItem).mock.calls.map(call => call[1])).toEqual(["ar", "ja"]);
  expect(i18n.getLocalePersistenceFailed()).toBe(false);
});
it("reports persistence failure, keeps the current language and allows an explicit retry", async () => {
  vi.mocked(storage.setItem).mockRejectedValueOnce(new Error("unavailable"));
  i18n.setLocale("tr"); await settle();
  expect(i18n.getLocale()).toBe("tr"); expect(i18n.getLocalePersistenceFailed()).toBe(true);
  i18n.setLocale("tr"); await settle(); expect(i18n.getLocalePersistenceFailed()).toBe(false);
});
it("keeps invalid dates unavailable and real timestamps locale-aware", () => {
  expect(i18n.formatDate("invalid")).toBe("—");
  expect(i18n.formatDate(0)).not.toBe("—");
});
