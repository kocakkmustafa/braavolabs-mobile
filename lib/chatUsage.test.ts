import { afterEach, it, expect, vi } from "vitest";
vi.mock("react-native", () => ({ I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, Platform: { OS: "ios" }, NativeModules: {} }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { answerMeta, chatUsageLine, replyPrice, type ChatMessage } from "./chat";

const message: ChatMessage = { role: "assistant", text: "ok", id: "1", at: 4, meta: "$92" };
const response = { answer: "ok", totalCostUsd: 0.000001, attempts: [{ costUsd: 1 }, { costUsd: 1 }] };
const receipt = { owner: 3, message, price: replyPrice(response) };

afterEach(() => setLocale("en", { persist: false }));

it("uses only the response amount once, never a chat total", () => {
  expect(chatUsageLine(t, 3, message, receipt)).toBe("Last reply $0.000001\nChat total · Cost and tokens unknown");
  expect(chatUsageLine(t, 3, message, receipt, true)).toBe("Last reply $0.000001");
  expect(answerMeta(response)).toBe("$0.000001");
  expect(answerMeta({ totalCostUsd: -1 })).toBe("—");
  expect(answerMeta({ totalCostUsd: 1e-7 })).toBe("<$0.000001");
  expect(replyPrice({ answer: "ok", totalCostUsd: 0 })).toBe("$0");
});
it("drops stale, restored or cleared observations", () => {
  setLocale("tr", { persist: false });
  for (const [owner, latest, seen] of [[4, message, receipt], [3, { ...message }, receipt], [3, undefined, receipt], [3, message, null]] as const) {
    expect(chatUsageLine(t, owner, latest, seen)).toBe("Sohbet toplamı · Tutar ve token bilinmiyor");
    expect(chatUsageLine(t, owner, latest, seen, true)).toBe("");
  }
});
it("says it in every language", () => {
  const lines = SUPPORTED_LOCALES.map(locale => { setLocale(locale, { persist: false }); return [chatUsageLine(t, 3, message, receipt), t("chat.convOffline")]; });
  expect(new Set(lines.map(l => l[0])).size).toBe(14);
  expect(new Set(lines.map(l => l[1])).size).toBe(14);
  for (const [line, blocked] of lines) { expect(line).toContain("$0.000001\n"); expect(line + blocked).not.toMatch(/[{}]|chat\./); }
});
it.each([-1, NaN, Infinity, "0", null])("rejects %j", totalCostUsd => {
  expect(replyPrice({ answer: "ok", totalCostUsd })).toBeNull();
});
