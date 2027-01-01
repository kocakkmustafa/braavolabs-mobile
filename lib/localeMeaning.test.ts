import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { setLocale, t, SUPPORTED_LOCALES, type Locale } from "./i18n";
import { externalCopy, EXTERNAL_COPY_FOR_TESTS } from "./externalAutomationCopy";
import { runCostCopy, RUN_COST_COPY_FOR_TESTS } from "./runCostConsentCopy";
import { phoneProofText, PHONE_PROOF_COPY } from "./phoneProofCopy";
import { TELEGRAM_COPY_FOR_TESTS } from "./telegramCopy";
import { CONTROL_COPY_FOR_TESTS } from "./externalControlCopy";
import { decisionHintCopy } from "./decisionHintCopy";
import { readFileSync } from "node:fs";

/** What a sentence says, held against the English: a translation carries the same meaning, no more and no less. */
afterEach(() => setLocale("en", { persist: false }));

function say(locale: Locale, key: string): string {
  const [part, name] = key.includes(":") ? key.split(":") : ["", key];
  if (part === "ext") return externalCopy(name as never, locale);
  if (part === "cost") return runCostCopy(name as never, locale);
  if (part === "proof") return phoneProofText(name as never, {}, locale);
  setLocale(locale, { persist: false });
  return t(key);
}

type Row = [Locale, string, ...string[]];
const SAYS: Row[] = [
  // the pairing question names this phone and the device IDs
  ["es-419", "pair.consent", "de este teléfono", "ID del dispositivo"],
  ["pt-BR", "pair.consent", "deste celular", "IDs do dispositivo"],
  ["it", "pair.consent", "di questo telefono", "ID del dispositivo"],
  ["fr", "pair.consent", "de ce téléphone", "ID d’appareil"],
  ["de", "pair.consent", "dieses Telefons", "Gerätekennungen"],
  ["ar", "pair.consent", "لهذا الهاتف", "الجهاز"],
  ["ja", "pair.consent", "この電話の", "デバイスID"],
  ["ko", "pair.consent", "이 휴대전화의", "기기 ID"],
  ["pl", "pair.consent", "tego telefonu", "urządzenia"],
  ["hi", "pair.consent", "इस फ़ोन की", "डिवाइस आईडी"],
  ["zh-Hans", "pair.consent", "本手机", "设备"],
  ["id", "pair.consent", "ponsel ini", "ID perangkat"],
  // "more members than that" keeps its comparison
  ["es-419", "teamSeats.tooFew", "que esa cantidad"],
  ["pt-BR", "teamSeats.tooFew", "do que isso"],
  ["de", "teamSeats.tooFew", "als diese Zahl"],
  ["fr", "teamSeats.tooFew", "que cela"],
  ["it", "teamSeats.tooFew", "di questo numero"],
  ["ko", "teamSeats.tooFew", "그보다"],
  ["id", "teamSeats.tooFew", "dari jumlah itu"],
  ["pl", "teamSeats.tooFew", "niż tyle"],
  // {members} is the team's member count: it stands with the word for members, not with the number of seats.
  ["en", "teamSeats.tooFew", "members ({members})"],
  ["es-419", "teamSeats.tooFew", "miembros ({members})"],
  ["pt-BR", "teamSeats.tooFew", "membros ({members})"],
  ["de", "teamSeats.tooFew", "Mitglieder ({members})"],
  ["fr", "teamSeats.tooFew", "membres ({members})"],
  ["it", "teamSeats.tooFew", "membri ({members})"],
  ["pl", "teamSeats.tooFew", "członków ({members})"],
  ["ja", "teamSeats.tooFew", "メンバー（{members}）"],
  ["id", "teamSeats.tooFew", "tim Anda ({members})"],
  ["ko", "teamSeats.tooFew", "구성원({members})"],
  ["ar", "teamSeats.tooFew", "فريقك ({members})"],
  ["zh-Hans", "teamSeats.tooFew", "成员（{members}）"],
  // archiving names the company
  ["it", "companyDetail.archiveTitle", "l’azienda"],
  ["it", "companyDetail.archiveBody", "l’azienda"],
  ["id", "companyDetail.archiveTitle", "perusahaan"],
  ["id", "companyDetail.archiveBody", "perusahaan"],
  ["pl", "companyDetail.archiveTitle", "firmę"],
  ["pl", "companyDetail.archiveBody", "firma"],
  ["ko", "companyDetail.archiveTitle", "회사"],
  ["ko", "companyDetail.archiveBody", "회사"],
  ["zh-Hans", "companyDetail.archiveTitle", "公司"],
  ["zh-Hans", "companyDetail.archiveBody", "公司"],
  ["hi", "companyDetail.archiveTitle", "कंपनी"],
  ["hi", "companyDetail.archiveBody", "कंपनी"],
  // commands of a linked session, said in the reader's language
  ["id", "offline.intro", "sesi tertaut"],
  ["id", "offline.toggleSubtitle", "sesi tertaut"],
  ["pl", "offline.intro", "połączonej sesji"],
  ["pl", "offline.toggleSubtitle", "połączonej sesji"],
  ["it", "offline.intro", "sessione collegata"],
  ["it", "offline.toggleSubtitle", "sessione collegata"],
  ["pt-BR", "offline.intro", "sessão vinculada"],
  ["pt-BR", "offline.toggleSubtitle", "sessão vinculada"],
  // one meaning each
  ["fr", "report.title", "le résultat"],
  ["es-419", "report.title", "resultado"],
  ["id", "report.title", "hasil"],
  ["de", "runDetail.sendSteering", "Hinweis"],
  ["de", "companion.sendSteer", "Hinweis"],
  ["de", "consent.revocable", "löscht deine Daten nie"],
  ["fr", "consent.revocable", "ne supprime jamais"],
  ["ar", "consent.grant", "الذكاء الاصطناعي"],
  ["de", "approvals.rejectBody", "das Prüfprotokoll"],
  ["hi", "register.iAgreeTo", "इनसे"],
  ["id", "notifications.accepted", "Tes diterima", "sudah sampai"],
  ["hi", "export.limited", "एक्सपोर्ट"],
  ["hi", "companion.receipt.refused_stale_turn", "बारी"],
  ["ar", "settings.compApprovalsSub", "عند إيقاف الخيار"],
  ["fr", "drafts.actionsUnavailable", "relecture"],
  ["pt-BR", "settings.crashReportsSub", "fechar inesperadamente"],
  ["zh-Hans", "cost.liveNote", "计量"],
  ["zh-Hans", "proof:intro", "处理图片"],
  ["zh-Hans", "ext:pollError", "检查提供方时"],
  ["ja", "inbox.bucket.stuck", "停滞中"],
  ["ja", "inbox.emptyStuck", "停滞中"],
  ["tr", "inbox.receipt.failed", "başarısız"],
  ["ja", "ext:LATE", "停滞"],
  ["ja", "ext:resume", "1件"],
  ["hi", "companion.kill", "समाप्त"],
  ["hi", "companion.killTitle", "समाप्त"],
  ["hi", "offline.intro", "“समाप्त करें”"],
  ["hi", "relayPanel.actionPause", "विराम"],
  ["hi", "relayPanel.status.paused", "विराम"],
  ["hi", "relayPanel.outcome.skipped-paused", "विराम"],
  ["hi", "orderedReviews.paused", "विराम"],
  ["hi", "ext:pause", "विराम"],
];

/** Every sentence of one language, with the copy that lives in its own files. */
function all(locale: Locale): Array<[string, string]> {
  setLocale(locale, { persist: false });
  const own: Array<[string, Record<string, Record<string, string>>]> = [
    ["ext", EXTERNAL_COPY_FOR_TESTS], ["cost", RUN_COST_COPY_FOR_TESTS], ["proof", PHONE_PROOF_COPY], ["tg", TELEGRAM_COPY_FOR_TESTS], ["ctl", CONTROL_COPY_FOR_TESTS],
  ];
  return [
    ...KEYS.map((key): [string, string] => [key, t(key)]),
    ...own.flatMap(([part, copy]) => Object.entries(copy[locale]!).map(([key, value]): [string, string] => [`${part}:${key}`, value])),
    ...(["signedNo", "siteNo"] as const).map((key): [string, string] => [`hint:${key}`, decisionHintCopy(key)]),
  ];
}
const KEYS = [...new Set([...readFileSync(new URL("./i18n.ts", import.meta.url), "utf8").matchAll(/^\s*"([a-zA-Z][\w.-]*\.[\w.-]+)":/gm)].map((m) => m[1]!))];
const word = (source: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${source})(?![\\p{L}\\p{M}])`, "iu");

/** [language, the term rule, the words outside it, the keys looked at] */
const TERMS: Array<[Locale, string, RegExp, RegExp?]> = [
  ["tr", "a run is a çalıştırma", /koşu/iu],
  ["tr", "a tenant is an organisation", /kiracı|(?<![a-z])tenant/iu],
  ["es-419", "a tenant is an organisation", word("tenant|tenants")],
  ["fr", "a tenant is an organisation", word("tenant|tenants")],
  ["it", "a tenant is an organisation", word("tenant|tenants")],
  ["ar", "a tenant is an organisation", /مستأجر/u],
  ["ar", "restoring a purchase is استعادة", /استرد|استرجاع|مسترد/u, /^(plans|teamSeats)\./],
  ["zh-Hans", "an agent is a 智能体", /代理/u, /^(?!cost:reason\.proxy$)/],
  ["zh-Hans", "a model token is a token", /令牌/u, /^(cost\.|cost:|playbook\.|receipt\.)/],
  ["fr", "the reader is addressed as vous", word("tu|toi|tes|ta|ton(?! de la marque)|t’\\p{L}+|t'\\p{L}+")],
  // The tu imperative, where a clause starts or follows "puis" / "et": words that are also a noun or "it opens" stay out.
  ["fr", "an instruction is in the vous form", /(?:^|[.;:!?…]\s+|(?<![\p{L}])(?:puis|et)\s+)(?:choisis|saisis|vérifie|réessaie|ajoute|appuie|reviens|recharge|attends|mets|regarde|colle|installe|essaie|sélectionne|envoie|relance|lis|garde|connecte|reconnecte)(?![\p{L}])/iu],
  ["id", "the reader is addressed as Anda", /(?<![\p{L}])(?:kamu|datamu|akunmu|sesimu|kodemu|komputermu|izinmu|penyediamu|peranmu|untukmu|keputusanmu|milikmu|pribadimu|aplikasimu|menanyakanmu|sandimu|batasmu|chat-mu|masukmu)(?![\p{L}])/iu],
];

describe("translations keep the meaning of the English", () => {
  it.each(SAYS)("%s %s", (locale, key, ...parts) => {
    const said = say(locale, key);
    for (const part of parts) expect(said).toContain(part);
  });

  it.each(TERMS)("%s: %s", (locale, _rule, outside, keys) => {
    const found = all(locale).filter(([key, value]) => (keys ? keys.test(key) : true) && outside.test(value));
    expect(found).toEqual([]);
  });

  it("hi: a pause is a विराम wherever the English says pause and not stop", () => {
    const english = new Map(all("en"));
    const found = all("hi").filter(([key, value]) => {
      const source = english.get(key) ?? "";
      return /\bpaus/i.test(source) && !/\bstop/i.test(source) && /रोक|रुक/u.test(value);
    });
    expect(found).toEqual([]);
  });

  it("has as many sentences as the English", () => {
    const sentences = (locale: Locale, key: string) => say(locale, key).split(/[.。।!?！？]\s*/u).filter(Boolean).length;
    for (const key of ["errorBoundary.body", "modelLimits.loadFailed"])
      for (const locale of SUPPORTED_LOCALES) expect([locale, key, sentences(locale, key)]).toEqual([locale, key, sentences("en", key)]);
  });
});
