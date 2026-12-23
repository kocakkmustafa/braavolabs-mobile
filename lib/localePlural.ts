import type { Locale } from "./localeRegistry";
type Category = "zero" | "one" | "two" | "few" | "many" | "other";
type Forms = Partial<Record<Category, string>> & { other: string };

/** Cardinal messages used by the existing flat {n} catalogue, not an ICU parser. */
const templates: Partial<Record<Locale, Record<string, Forms>>> = {};
function group(locale: Locale, keys: string[], forms: Forms) {
  const dictionary = templates[locale] ??= {};
  keys.forEach(key => { dictionary[key] = forms; });
}
const steps = ["workflows.stepCount", "status.stepCount", "workflowDetail.stepCount"];
const agents = ["companies.agentCount", "companyDetail.agentCount"];
group("pl", steps, { one: "{n} krok", few: "{n} kroki", many: "{n} kroków", other: "{n} kroku" });
group("pl", agents, { one: "{n} agent", few: "{n} agenci", many: "{n} agentów", other: "{n} agenta" });
group("pl", ["companies.count"], { one: "{n} obszar roboczy", few: "{n} obszary robocze", many: "{n} obszarów roboczych", other: "{n} obszaru roboczego" });
group("pl", ["risks.eventCount"], { one: "{n} zdarzenie", few: "{n} zdarzenia", many: "{n} zdarzeń", other: "{n} zdarzenia" });
group("pl", ["dashboard.runsStreaming"], { one: "Trwa {n} uruchomienie", few: "Trwają {n} uruchomienia", many: "Trwa {n} uruchomień", other: "Uruchomienia w toku: {n}" });
group("pl", ["dashboard.approvalsWaiting"], { one: "{n} oczekujące zatwierdzenie", few: "{n} oczekujące zatwierdzenia", many: "{n} oczekujących zatwierdzeń", other: "Zatwierdzenia oczekujące: {n}" });
group("pl", ["time.inDays"], { one: "za {n} dzień", other: "za {n} dni" });
group("pl", ["time.daysAgo"], { one: "{n} dzień temu", other: "{n} dni temu" });
group("pl", ["time.yearsAgo"], { one: "{n} rok temu", few: "{n} lata temu", many: "{n} lat temu", other: "{n} roku temu" });

group("ar", steps, { zero: "لا خطوات", one: "خطوة واحدة", two: "خطوتان", few: "{n} خطوات", many: "{n} خطوة", other: "{n} خطوة" });
group("ar", agents, { zero: "لا وكلاء", one: "وكيل واحد", two: "وكيلان", few: "{n} وكلاء", many: "{n} وكيلاً", other: "{n} وكيل" });
group("ar", ["companies.count"], { zero: "لا مساحات عمل", one: "مساحة عمل واحدة", two: "مساحتا عمل", few: "{n} مساحات عمل", many: "{n} مساحة عمل", other: "{n} مساحة عمل" });
group("ar", ["risks.eventCount"], { zero: "لا أحداث", one: "حدث واحد", two: "حدثان", few: "{n} أحداث", many: "{n} حدثًا", other: "{n} حدث" });
group("ar", ["dashboard.runsStreaming"], { zero: "لا عمليات تشغيل جارية", one: "عملية تشغيل واحدة جارية", two: "عمليتا تشغيل جاريتان", few: "{n} عمليات تشغيل جارية", many: "{n} عملية تشغيل جارية", other: "{n} عملية تشغيل جارية" });
group("ar", ["dashboard.approvalsWaiting"], { zero: "لا موافقات بانتظار القرار", one: "موافقة واحدة بانتظار القرار", two: "موافقتان بانتظار القرار", few: "{n} موافقات بانتظار القرار", many: "{n} موافقة بانتظار القرار", other: "{n} موافقة بانتظار القرار" });
const arabicTime = {
  Minutes: { one: "دقيقة واحدة", two: "دقيقتين", few: "{n} دقائق", many: "{n} دقيقة", other: "{n} دقيقة" },
  Hours: { one: "ساعة واحدة", two: "ساعتين", few: "{n} ساعات", many: "{n} ساعة", other: "{n} ساعة" },
  Days: { one: "يوم واحد", two: "يومين", few: "{n} أيام", many: "{n} يومًا", other: "{n} يوم" },
  Months: { one: "شهر واحد", two: "شهرين", few: "{n} أشهر", many: "{n} شهرًا", other: "{n} شهر" },
  Years: { one: "سنة واحدة", two: "سنتين", few: "{n} سنوات", many: "{n} سنة", other: "{n} سنة" },
};
for (const [unit, forms] of Object.entries(arabicTime)) {
  const ago = Object.fromEntries(Object.entries(forms).map(([category, value]) => [category, `منذ ${value}`])) as Forms;
  group("ar", [`time.${unit.toLowerCase()}Ago`], ago);
  if (["Minutes", "Hours", "Days"].includes(unit)) {
    const future = Object.fromEntries(Object.entries(forms).map(([category, value]) => [category, `بعد ${value}`])) as Forms;
    group("ar", [`time.in${unit}`], future);
  }
}

for (const [locale, one, other] of [["en", "step", "steps"], ["de", "Schritt", "Schritte"], ["fr", "étape", "étapes"], ["es-419", "paso", "pasos"], ["pt-BR", "etapa", "etapas"], ["it", "passaggio", "passaggi"]] as const) {
  group(locale, steps, { one: `{n} ${one}`, other: `{n} ${other}` });
}
group("en", agents, { one: "{n} agent", other: "{n} agents" });
group("en", ["companies.count"], { one: "{n} workspace", other: "{n} workspaces" });
group("en", ["risks.eventCount"], { one: "{n} event", other: "{n} events" });
group("en", ["dashboard.runsStreaming"], { one: "{n} run streaming", other: "{n} runs streaming" });
group("en", ["dashboard.approvalsWaiting"], { one: "{n} approval waiting", other: "{n} approvals waiting" });
group("es-419", agents, { one: "{n} agente", other: "{n} agentes" });
group("es-419", ["companies.count"], { one: "{n} espacio de trabajo", other: "{n} espacios de trabajo" });
group("es-419", ["risks.eventCount"], { one: "{n} evento", other: "{n} eventos" });
group("es-419", ["dashboard.runsStreaming"], { one: "{n} ejecución transmitiéndose", other: "{n} ejecuciones transmitiéndose" });
group("es-419", ["dashboard.approvalsWaiting"], { one: "{n} aprobación en espera", other: "{n} aprobaciones en espera" });
group("pt-BR", agents, { one: "{n} agente", other: "{n} agentes" });
group("pt-BR", ["companies.count"], { one: "{n} espaço de trabalho", other: "{n} espaços de trabalho" });
group("pt-BR", ["risks.eventCount"], { one: "{n} evento", other: "{n} eventos" });
group("pt-BR", ["dashboard.runsStreaming"], { one: "{n} execução em transmissão", other: "{n} execuções em transmissão" });
group("pt-BR", ["dashboard.approvalsWaiting"], { one: "{n} aprovação pendente", other: "{n} aprovações pendentes" });
group("de", agents, { one: "{n} Agent", other: "{n} Agenten" });
group("de", ["companies.count"], { one: "{n} Arbeitsbereich", other: "{n} Arbeitsbereiche" });
group("de", ["risks.eventCount"], { one: "{n} Ereignis", other: "{n} Ereignisse" });
group("de", ["dashboard.runsStreaming"], { one: "{n} Lauf wird live übertragen", other: "{n} Läufe werden live übertragen" });
group("de", ["dashboard.approvalsWaiting"], { one: "{n} Freigabe wartet", other: "{n} Freigaben warten" });
group("fr", agents, { one: "{n} agent", other: "{n} agents" });
group("fr", ["companies.count"], { one: "{n} espace de travail", other: "{n} espaces de travail" });
group("fr", ["risks.eventCount"], { one: "{n} événement", other: "{n} événements" });
group("fr", ["dashboard.runsStreaming"], { one: "{n} exécution en cours", other: "{n} exécutions en cours" });
group("fr", ["dashboard.approvalsWaiting"], { one: "{n} approbation en attente", other: "{n} approbations en attente" });
group("de", ["drafts.awaitingReview"], { one: "{n} wartet auf Prüfung", other: "{n} warten auf Prüfung" });
group("es-419", ["time.monthsAgo"], { one: "hace {n} mes", other: "hace {n} meses" });
group("es-419", ["time.yearsAgo"], { one: "hace {n} año", other: "hace {n} años" });
group("pt-BR", ["time.monthsAgo"], { one: "há {n} mês", other: "há {n} meses" });
group("pt-BR", ["time.yearsAgo"], { one: "há {n} ano", other: "há {n} anos" });
group("de", ["time.monthsAgo"], { one: "vor {n} Monat", other: "vor {n} Monaten" });
group("de", ["time.yearsAgo"], { one: "vor {n} Jahr", other: "vor {n} Jahren" });
group("fr", ["time.yearsAgo"], { one: "il y a {n} an", other: "il y a {n} ans" });
group("it", ["time.monthsAgo"], { one: "{n} mese fa", other: "{n} mesi fa" });
group("it", ["time.yearsAgo"], { one: "{n} anno fa", other: "{n} anni fa" });

// Calls in a chat total. Locales without a form here keep their one catalogue line.
for (const [locale, head, one, other] of [["en", "Chat total: {usd}", "call", "calls"], ["de", "Chat-Summe: {usd}", "Aufruf", "Aufrufe"],
  ["fr", "Total du chat : {usd}", "appel", "appels"], ["es-419", "Total del chat: {usd}", "llamada", "llamadas"],
  ["pt-BR", "Total do chat: {usd}", "chamada", "chamadas"], ["it", "Totale della chat: {usd}", "chiamata", "chiamate"]] as const) {
  group(locale, ["chat.convTotal"], { one: `${head} ({n} ${one})`, other: `${head} ({n} ${other})` });
}
const arTotal = (calls: string) => `إجمالي المحادثة: {usd} (${calls})`;
group("ar", ["chat.convTotal"], { zero: arTotal("لا استدعاءات"), one: arTotal("استدعاء واحد"), two: arTotal("استدعاءان"), few: arTotal("{n} استدعاءات"), many: arTotal("{n} استدعاءً"), other: arTotal("{n} استدعاء") });

/** Deterministic PL/AR fallback when an engine omits Intl.PluralRules. */
export function cardinalCategory(locale: Locale, value: number): Category {
  try { if (typeof Intl?.PluralRules === "function") return new Intl.PluralRules(locale).select(value); } catch { /* fall through */ }
  const n = Math.abs(value), integer = Number.isInteger(n), mod100 = n % 100, mod10 = n % 10;
  if (locale === "pl") return n === 1 ? "one" : !integer ? "other" : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14) ? "few" : "many";
  if (locale === "ar") return !integer ? "other" : n === 0 ? "zero" : n === 1 ? "one" : n === 2 ? "two" : mod100 >= 3 && mod100 <= 10 ? "few" : mod100 >= 11 && mod100 <= 99 ? "many" : "other";
  if (locale === "fr" || locale === "pt-BR") return n >= 0 && n < 2 ? "one" : "other";
  return n === 1 ? "one" : "other";
}

export function pluralMessage(locale: Locale, key: string, value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !templates[locale]?.[key]) return null;
  const forms = templates[locale]![key];
  return forms[cardinalCategory(locale, value)] ?? forms.other;
}
