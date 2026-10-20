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
"pt-BR": ["Bloquear novas solicitações de IA","A IA no dispositivo não está disponível nesta versão."],
"ja": ["新しいAIリクエストをブロック","このバージョンでは端末上でのAI実行を利用できません。"],
  en: ["Block new AI requests", "On-device AI is not available in this version."],
  tr: ["Yeni yapay zekâ isteklerini engelle", "Bu sürümde cihaz içinde çalışan yapay zekâ bulunmuyor."],
  "es-419": ["Bloquear nuevas solicitudes de IA", "La IA en el dispositivo no está disponible en esta versión."],
  de: ["Neue KI-Anfragen blockieren", "KI auf dem Gerät ist in dieser Version nicht verfügbar."],
  fr: ["Bloquer les nouvelles requêtes IA", "L’IA sur l’appareil n’est pas disponible dans cette version."],
  ar: ["حظر طلبات الذكاء الاصطناعي الجديدة", "الذكاء الاصطناعي على الجهاز غير متاح في هذا الإصدار."],
};

describe("AI blocking disclosure in every app language", () => {
  it.each(SUPPORTED_LOCALES)("%s labels the actual feature and unavailable native AI", (locale) => {
    setLocale(locale, { persist: false });
    expect(t("offline.toggleLabel")).toBe(labels[locale][0]);
    expect(t("offline.unavailable")).toBe(labels[locale][1]);
    for (const key of ["offline.intro", "offline.footer", "offline.statusBlocked", "offline.statusAllowed", "chat.errOfflineBlocked", "chat.offlineBlockedNotice"]) {
      expect(t(key)).not.toBe(key);
      expect(t(key)).not.toContain("Gemma");
      expect(t(key)).not.toContain("LiteRT");
    }
  });
});
