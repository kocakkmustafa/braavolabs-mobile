import { afterEach, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform:{OS:"ios"},I18nManager:{allowRTL:vi.fn(),forceRTL:vi.fn()} }));
vi.mock("@react-native-async-storage/async-storage", () => ({default:{getItem:vi.fn(async()=>null),setItem:vi.fn(async()=>{})}}));
import { setLocale,t,SUPPORTED_LOCALES,type Locale } from "./i18n";
afterEach(()=>setLocale("en",{persist:false}));
const cases: Array<[Locale,string,string,string]> = [
  ["es-419","companies.agentCount","1 agente","2 agentes"], ["es-419","companyDetail.agentCount","1 agente","2 agentes"],
  ["es-419","companies.count","1 espacio de trabajo","2 espacios de trabajo"], ["es-419","risks.eventCount","1 evento","2 eventos"],
  ["es-419","dashboard.runsStreaming","1 ejecución transmitiéndose","2 ejecuciones transmitiéndose"], ["es-419","dashboard.approvalsWaiting","1 aprobación en espera","2 aprobaciones en espera"],
  ["pt-BR","companies.agentCount","1 agente","2 agentes"], ["pt-BR","companyDetail.agentCount","1 agente","2 agentes"],
  ["pt-BR","companies.count","1 espaço de trabalho","2 espaços de trabalho"], ["pt-BR","risks.eventCount","1 evento","2 eventos"],
  ["pt-BR","dashboard.runsStreaming","1 execução em transmissão","2 execuções em transmissão"], ["pt-BR","dashboard.approvalsWaiting","1 aprovação pendente","2 aprovações pendentes"],
  ["de","companies.agentCount","1 Agent","2 Agenten"], ["de","companyDetail.agentCount","1 Agent","2 Agenten"],
  ["de","companies.count","1 Arbeitsbereich","2 Arbeitsbereiche"], ["de","risks.eventCount","1 Ereignis","2 Ereignisse"],
  ["de","dashboard.runsStreaming","1 Lauf wird live übertragen","2 Läufe werden live übertragen"], ["de","dashboard.approvalsWaiting","1 Freigabe wartet","2 Freigaben warten"],
  ["fr","companies.agentCount","1 agent","2 agents"], ["fr","companyDetail.agentCount","1 agent","2 agents"],
  ["fr","companies.count","1 espace de travail","2 espaces de travail"], ["fr","risks.eventCount","1 événement","2 événements"],
  ["fr","dashboard.runsStreaming","1 exécution en cours","2 exécutions en cours"], ["fr","dashboard.approvalsWaiting","1 approbation en attente","2 approbations en attente"],
  ["es-419","time.monthsAgo","hace 1 mes","hace 2 meses"], ["pt-BR","time.monthsAgo","há 1 mês","há 2 meses"],
  ["pt-BR","time.yearsAgo","há 1 ano","há 2 anos"], ["fr","time.yearsAgo","il y a 1 an","il y a 2 ans"],
  ["de","drafts.awaitingReview","1 wartet auf Prüfung","2 warten auf Prüfung"],
];
it.each(cases)("%s %s routes actual singular and plural through the selector",(locale,key,one,two)=>{
  setLocale(locale,{persist:false});expect(t(key,{n:1})).toBe(one);expect(t(key,{n:2})).toBe(two);
});
it.each(SUPPORTED_LOCALES)("%s keeps both counters explicit and all claim corrections available",locale=>{
  setLocale(locale,{persist:false});
  for(const n of [0,1,2,5,100,1.5]) for(const [key,vars] of [["workflows.subtitle",{scheduled:n,total:n}],["companion.summary",{total:n,running:n}]] as const){
    const output=t(key,vars);expect(output).not.toMatch(/\{(?:scheduled|total|running)\}/);
    expect(output.split(new Intl.NumberFormat(locale,{useGrouping:false}).format(n)).length-1).toBe(2);
  }
  expect(t("chat.errNoProvider")).not.toBe("chat.errNoProvider");expect(t("cost.estimateFree")).not.toBe("cost.estimateFree");
});
it("preserves paused versus stopped, session authentication, severity and explicit draft negation",()=>{
  setLocale("hi",{persist:false});expect(t("status.paused")).toBe("विराम दिया गया");expect(t("companyDetail.pause")).toBe("विराम दें");expect(t("settings.compMotionTitle")).toBe("एनिमेशन कम करें");
  setLocale("ar",{persist:false});for(const key of ["job.paused","job.statePaused","companyDetail.paused"])expect(t(key)).toBe("متوقف مؤقتًا");
  expect(t("companies.agentCount",{n:-1})).toContain(new Intl.NumberFormat("ar",{useGrouping:false}).format(-1));
  setLocale("tr",{persist:false});expect(t("drafts.approveConfirmBody")).toBe("Taslağı göndermeden veya yayımlamadan onaylar.");expect(t("notifications.riskShieldDesc")).toContain("ciddiyet");
  setLocale("id",{persist:false});expect(t("notifications.riskShieldDesc")).toContain("keparahan");
});

it.each(SUPPORTED_LOCALES)("distinguishes consecutive failures from a generic pause in %s", locale => {
  setLocale(locale, { persist: false });
  const label = t("job.failurePause");
  expect(label.trim()).not.toBe("");
  expect(label).not.toBe("job.failurePause");
  expect(label).not.toBe(t("job.paused"));
  if (locale !== "en") expect(label).not.toBe("Paused after consecutive failures");
});
