import type { Locale } from "./localeRegistry";
type Category = "zero" | "one" | "two" | "few" | "many" | "other";
type Forms = Partial<Record<Category, string>> & { other: string };

/** Cardinal messages used by the existing flat {n} / {count} catalogue, not an ICU parser. */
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

// Runs in a month, and the answer of "Stop everything". Polish says the last two without a declined word.
group("en", ["modelLimits.runs"], { one: "{n} run this month", other: "{n} runs this month" });
group("en", ["relayPanel.runs"], { one: "{count} run this month", other: "{count} runs this month" });
group("en", ["settings.emergencyDone"], { one: "Stop requested for {count} run.", other: "Stop requested for {count} runs." });
group("en", ["settings.emergencyRemaining"], { one: "{count} run still working. Check it and try again.", other: "{count} runs still working. Check them and try again." });
group("es-419", ["modelLimits.runs"], { one: "{n} ejecución este mes", other: "{n} ejecuciones este mes" });
group("es-419", ["relayPanel.runs"], { one: "{count} ejecución este mes", other: "{count} ejecuciones este mes" });
group("es-419", ["settings.emergencyDone"], { one: "Se solicitó detener {count} ejecución.", other: "Se solicitó detener {count} ejecuciones." });
group("es-419", ["settings.emergencyRemaining"], { one: "{count} ejecución sigue en marcha. Revísala e inténtalo de nuevo.", other: "{count} ejecuciones siguen en marcha. Revísalas e inténtalo de nuevo." });
group("de", ["modelLimits.runs"], { one: "{n} Lauf diesen Monat", other: "{n} Läufe diesen Monat" });
group("de", ["relayPanel.runs"], { one: "{count} Ausführung diesen Monat", other: "{count} Ausführungen diesen Monat" });
group("de", ["settings.emergencyDone"], { one: "Stopp für {count} Lauf angefordert.", other: "Stopp für {count} Läufe angefordert." });
group("de", ["settings.emergencyRemaining"], { one: "{count} Lauf läuft noch. Prüfe ihn und versuche es erneut.", other: "{count} Läufe laufen noch. Prüfe sie und versuche es erneut." });
group("fr", ["modelLimits.runs"], { one: "{n} exécution ce mois-ci", other: "{n} exécutions ce mois-ci" });
group("fr", ["relayPanel.runs"], { one: "{count} exécution ce mois-ci", other: "{count} exécutions ce mois-ci" });
group("fr", ["settings.emergencyDone"], { one: "Arrêt demandé pour {count} exécution.", other: "Arrêt demandé pour {count} exécutions." });
group("fr", ["settings.emergencyRemaining"], { one: "{count} exécution toujours en cours. Vérifiez-la et réessayez.", other: "{count} exécutions toujours en cours. Vérifiez-les et réessayez." });
group("it", ["modelLimits.runs"], { one: "{n} esecuzione questo mese", other: "{n} esecuzioni questo mese" });
group("it", ["relayPanel.runs"], { one: "{count} esecuzione questo mese", other: "{count} esecuzioni questo mese" });
group("it", ["settings.emergencyDone"], { one: "Arresto richiesto per {count} esecuzione.", other: "Arresto richiesto per {count} esecuzioni." });
group("it", ["settings.emergencyRemaining"], { one: "{count} esecuzione ancora in corso. Controllala e riprova.", other: "{count} esecuzioni ancora in corso. Controllale e riprova." });
group("pt-BR", ["modelLimits.runs"], { one: "{n} execução neste mês", other: "{n} execuções neste mês" });
group("pt-BR", ["relayPanel.runs"], { one: "{count} execução este mês", other: "{count} execuções este mês" });
group("pt-BR", ["settings.emergencyDone"], { one: "Parada solicitada para {count} execução.", other: "Parada solicitada para {count} execuções." });
group("pt-BR", ["settings.emergencyRemaining"], { one: "{count} execução ainda em andamento. Verifique-a e tente de novo.", other: "{count} execuções ainda em andamento. Verifique-as e tente de novo." });
group("hi", ["settings.emergencyRemaining"], { one: "{count} रन अभी भी चल रहा है। उसे जाँचें और फिर कोशिश करें।", other: "{count} रन अभी भी चल रहे हैं। उन्हें जाँचें और फिर कोशिश करें।" });
group("pl", ["modelLimits.runs"], { one: "{n} uruchomienie w tym miesiącu", few: "{n} uruchomienia w tym miesiącu", many: "{n} uruchomień w tym miesiącu", other: "{n} uruchomienia w tym miesiącu" });
group("ar", ["modelLimits.runs"], { zero: "لا تشغيلات هذا الشهر", one: "تشغيل واحد هذا الشهر", two: "تشغيلان هذا الشهر", few: "{n} تشغيلات هذا الشهر", many: "{n} تشغيلًا هذا الشهر", other: "{n} تشغيل هذا الشهر" });
group("ar", ["relayPanel.runs"], { zero: "لا تشغيلات هذا الشهر", one: "تشغيل واحد هذا الشهر", two: "تشغيلان هذا الشهر", few: "{count} تشغيلات هذا الشهر", many: "{count} تشغيلًا هذا الشهر", other: "{count} تشغيل هذا الشهر" });
group("ar", ["settings.emergencyDone"], { zero: "لم يُطلب إيقاف أي تشغيل.", one: "تم طلب إيقاف تشغيل واحد.", two: "تم طلب إيقاف تشغيلين.", few: "تم طلب إيقاف {count} تشغيلات.", many: "تم طلب إيقاف {count} تشغيلًا.", other: "تم طلب إيقاف {count} تشغيل." });
group("ar", ["settings.emergencyRemaining"], { zero: "لا تشغيلات قيد العمل. تحقق وحاول مرة أخرى.", one: "ما زال تشغيل واحد قيد العمل. تحقق منه وحاول مرة أخرى.", two: "ما زال تشغيلان قيد العمل. تحقق منهما وحاول مرة أخرى.", few: "ما زالت {count} تشغيلات قيد العمل. تحقق منها وحاول مرة أخرى.", many: "ما زال {count} تشغيلًا قيد العمل. تحقق منها وحاول مرة أخرى.", other: "ما زال {count} تشغيل قيد العمل. تحقق منها وحاول مرة أخرى." });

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
