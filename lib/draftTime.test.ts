import { afterEach, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { setLocale, t, SUPPORTED_LOCALES, type Locale } from "./i18n";
import { draftTimeKey } from "./draftPresentation";

afterEach(() => setLocale("en", { persist: false }));

// A draft's time: a waiting draft, an approved one, a sent one. English and Turkish as approved for the phone, the other languages as on the web.
const words: Array<[Locale, string, string, string]> = [
  ["en", "Requested time (not approved):", "Requested time (won't publish automatically):", "Requested time:"],
  ["tr", "İstenen zaman (onaylanmadı):", "İstenen zaman (kendiliğinden yayımlanmaz):", "İstenen zaman:"],
  ["es-419", "Hora deseada, sin aprobar:", "Hora deseada, no se publica automáticamente:", "Hora deseada:"],
  ["pt-BR", "Horário desejado, não aprovado:", "Horário desejado, não é publicado automaticamente:", "Horário desejado:"],
  ["de", "Gewünschte Zeit, nicht genehmigt:", "Gewünschte Zeit, wird nicht automatisch veröffentlicht:", "Gewünschte Zeit:"],
  ["fr", "Heure souhaitée, non approuvée :", "Heure souhaitée, pas de publication automatique :", "Heure souhaitée :"],
  ["ja", "希望日時（未承認）:", "希望日時（自動では公開されません）:", "希望日時："],
  ["ar", "الوقت المطلوب، غير موافق عليه:", "الوقت المطلوب، لا يُنشر تلقائيًا:", "الوقت المطلوب:"],
  ["it", "Orario desiderato, non approvato:", "Orario desiderato, non viene pubblicato automaticamente:", "Orario desiderato:"],
  ["ko", "희망 시간, 승인되지 않음:", "희망 시간, 자동으로 게시되지 않음:", "희망 시간:"],
  ["id", "Waktu yang diinginkan, belum disetujui:", "Waktu yang diinginkan, tidak terbit otomatis:", "Waktu yang diinginkan:"],
  ["pl", "Życzony termin, niezatwierdzony:", "Życzony termin, bez automatycznej publikacji:", "Życzony termin:"],
  ["hi", "इच्छित समय, मंज़ूर नहीं:", "इच्छित समय, अपने-आप प्रकाशित नहीं होता:", "इच्छित समय:"],
  ["zh-Hans", "期望时间，未批准：", "期望时间，不会自动发布：", "期望时间："],
];

it("has the words in every language of the app", () => {
  expect(words.map(([locale]) => locale).sort()).toEqual([...SUPPORTED_LOCALES].sort());
});

it.each(words)("%s says of a draft's time in the approved words", (locale, wished, approved, sent) => {
  setLocale(locale, { persist: false });
  expect(t(draftTimeKey("PENDING"))).toBe(wished);
  expect(t(draftTimeKey("REJECTED"))).toBe(wished);
  expect(t(draftTimeKey("ARCHIVED"))).toBe(wished);
  expect(t(draftTimeKey("APPROVED"))).toBe(approved);
  expect(t(draftTimeKey("PUBLISHED"))).toBe(sent);
});
