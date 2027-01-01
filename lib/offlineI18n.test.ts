import { describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";

const labels = {
  it: "Blocca nuove richieste AI",
  ko: "새 AI 요청 차단",
  id: "Blokir permintaan AI baru",
  pl: "Blokuj nowe żądania AI",
  hi: "नए AI अनुरोध रोकें",
  "zh-Hans": "阻止新的 AI 请求",
"pt-BR": "Bloquear novas solicitações de IA",
"ja": "新しいAIリクエストをブロック",
  en: "Block new AI requests",
  tr: "Yeni yapay zekâ isteklerini engelle",
  "es-419": "Bloquear nuevas solicitudes de IA",
  de: "Neue KI-Anfragen blockieren",
  fr: "Bloquer les nouvelles requêtes IA",
  ar: "حظر طلبات الذكاء الاصطناعي الجديدة",
};

describe("AI blocking disclosure in every app language", () => {
  it.each(SUPPORTED_LOCALES)("%s labels the actual feature", (locale) => {
    setLocale(locale, { persist: false });
    expect(t("offline.toggleLabel")).toBe(labels[locale]);
    for (const key of ["offline.intro", "offline.footer", "offline.statusBlocked", "offline.statusAllowed", "chat.errOfflineBlocked", "chat.offlineBlockedNotice"]) {
      expect(t(key)).not.toBe(key);
      expect(t(key)).not.toContain("Gemma");
      expect(t(key)).not.toContain("LiteRT");
    }
  });

  it.each(SUPPORTED_LOCALES)("%s names the buttons this setting does not hold back", (locale) => {
    setLocale(locale, { persist: false });
    for (const button of ["companion.deny", "companion.kill", "relayChat.stop"]) expect(t("offline.intro")).toMatch(new RegExp(`[“„«「]\\s?${t(button)}\\s?[”“»」]`));
  });
});
