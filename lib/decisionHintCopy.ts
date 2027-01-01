import { getLocale, type Locale } from "./i18n";

// SEAL-2: what a no does, for the screen reader, where no text of the page says it. Every locale has every key.
export type DecisionHintKey = "signedNo" | "siteNo";
type Copy = Record<DecisionHintKey, string>;

const COPY: Record<Locale, Copy> = {
  en: { signedNo: "Your no is recorded. It starts nothing.", siteNo: "The site is not read. The run is not cancelled." },
  tr: { signedNo: "Hayır cevabınız kaydedilir. Hiçbir şey başlatmaz.", siteNo: "Site okunmaz. Çalıştırma iptal edilmez." },
  "es-419": { signedNo: "Se registra tu negativa. No inicia nada.", siteNo: "El sitio no se lee. La ejecución no se cancela." },
  de: { signedNo: "Dein Nein wird festgehalten. Es startet nichts.", siteNo: "Die Website wird nicht gelesen. Der Lauf wird nicht abgebrochen." },
  fr: { signedNo: "Votre refus est enregistré. Il ne lance rien.", siteNo: "Le site n’est pas lu. L’exécution n’est pas annulée." },
  ar: { signedNo: "يُسجَّل رفضك. ولا يبدأ أي شيء.", siteNo: "لن يُقرأ الموقع. لن يُلغى التشغيل." },
  hi: { signedNo: "आपका इनकार दर्ज किया जाता है। इससे कुछ शुरू नहीं होता।", siteNo: "साइट नहीं पढ़ी जाती। रन रद्द नहीं होता।" },
  id: { signedNo: "Penolakan Anda dicatat. Ini tidak memulai apa pun.", siteNo: "Situs tidak dibaca. Proses tidak dibatalkan." },
  it: { signedNo: "Il tuo rifiuto viene registrato. Non avvia nulla.", siteNo: "Il sito non viene letto. L’esecuzione non viene annullata." },
  ja: { signedNo: "却下が記録されます。これによって何も開始されません。", siteNo: "サイトは読み取られません。実行はキャンセルされません。" },
  ko: { signedNo: "거부가 기록됩니다. 이로 인해 시작되는 작업은 없습니다.", siteNo: "사이트를 읽지 않습니다. 실행은 취소되지 않습니다." },
  pl: { signedNo: "Twoja odmowa zostanie zapisana. Niczego nie uruchamia.", siteNo: "Strona nie zostanie odczytana. Uruchomienie nie zostanie anulowane." },
  "pt-BR": { signedNo: "Sua recusa é registrada. Ela não inicia nada.", siteNo: "O site não é lido. A execução não é cancelada." },
  "zh-Hans": { signedNo: "您的拒绝会被记录。这不会启动任何操作。", siteNo: "不会读取该网站。运行不会被取消。" },
};

export const decisionHintCopy = (key: DecisionHintKey): string => (COPY[getLocale()] ?? COPY.en)[key];
