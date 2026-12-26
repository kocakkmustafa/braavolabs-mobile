import { expect, it, vi } from "vitest";

vi.mock("expo-crypto", () => ({}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} } }));
import type { Approval, AuthSessionSnapshot } from "./api";
import { siteOnlyNo } from "./phoneSite";

const card = (more: object = {}) => ({ id: "ap-1", status: "PENDING", siteQuestion: { surface: "phone", mine: true }, ...more }) as unknown as Approval;

it("a build without the phone's own key names no password: Settings would have no place for it", () => {
  expect(siteOnlyNo(card(), null, {} as AuthSessionSnapshot)).toBe("other_device");
  expect(siteOnlyNo(card({ siteQuestion: undefined }), null, {} as AuthSessionSnapshot)).toBeNull();
  expect(siteOnlyNo(card({ onlyNo: "run_over" }), null, {} as AuthSessionSnapshot)).toBe("run_over");
});
