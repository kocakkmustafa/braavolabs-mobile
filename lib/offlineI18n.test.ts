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
  it: ["Blocca nuove richieste AI", "L’AI sul dispositivo non è disponibile in questa versione."],
  ko: ["새 AI 요청 차단", "이 버전에서는 기기 내 AI를 사용할 수 없습니다."],
  id: ["Blokir permintaan AI baru", "AI di perangkat tidak tersedia dalam versi ini."],
  pl: ["Blokuj nowe żądania AI", "AI na urządzeniu nie jest dostępna w tej wersji."],
  hi: ["नए AI अनुरोध रोकें", "इस संस्करण में डिवाइस पर AI उपलब्ध नहीं है।"],
  "zh-Hans": ["阻止新的 AI 请求", "此版本不支持设备端 AI。"],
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
