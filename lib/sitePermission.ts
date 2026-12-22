import { getLocale, type Locale } from "./i18n";

// BRA-474 ONY-06. A site permission asked on the phone (platform
// phone-permission.ts, tool site.permission.v1): one agent may read one HTTPS
// site once, or until its task ends. The phone signs its own grant; the platform
// copies the verdict onto the question. Never a standing permission.
export const SITE_PERMISSION_TOOL = "site.permission.v1";

export type SitePermission = Readonly<{ origin: string; duration: "once" | "task" }>;

const id = /^[a-zA-Z0-9_:-]{1,200}$/;
const isId = (v: unknown): v is string => typeof v === "string" && id.test(v);
// What the sentence promises, with a little room for the clock of this phone.
const longest = { once: 15 * 60_000, task: 24 * 60 * 60_000 + 5 * 60_000 };
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
// A plain ASCII origin: what is shown is exactly what is allowed.
const site = /^https:\/\/[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[1-9][0-9]{0,4})?$/;

function exact(value: unknown, keys: string): value is Record<string, unknown> {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

/** The permission the signed bytes ask for, or null for anything but the exact shape bound to this review. */
export function parseSitePermission(input: unknown, bound: {
  tenantId: string; userId: string; companyId: string; approvalRunId: string;
}): SitePermission | null {
  if (!exact(input, "approvalId authority choice op") || input.op !== "allow-site" ||
      !isId(input.approvalId) || input.approvalId.startsWith("p16_")) return null;
  const { authority: a, choice: c } = input;
  if (!exact(a, "agentId authorizationRevision baseline companyId costMicros mode origin planVersion policyRevision " +
      "restriction role runId tenantId thresholdMicros toolName userId") ||
      a.tenantId !== bound.tenantId || a.userId !== bound.userId || a.companyId !== bound.companyId ||
      !isId(a.agentId) || !isId(a.runId) || a.runId === bound.approvalRunId || bound.approvalRunId.startsWith("pr16_") ||
      !isId(a.authorizationRevision) || !isId(a.policyRevision) || !count(a.planVersion) || a.planVersion < 1 ||
      !["OWNER", "ADMIN", "MEMBER"].includes(a.role as string) || a.toolName !== "browser.read" ||
      ![a.baseline, a.restriction].every(v => v === "inherit" || v === "require-approval") ||
      (a.mode !== "auto" && a.mode !== "ask") || a.costMicros !== 0 || !count(a.thresholdMicros) || a.thresholdMicros < 0 ||
      typeof a.origin !== "string" || !site.test(a.origin)) return null;
  if (!exact(c, "actionHash duration expiresAt surface") || c.surface !== "phone" ||
      (c.duration !== "once" && c.duration !== "task") || !count(c.expiresAt) || c.expiresAt <= Date.now() || c.expiresAt > Date.now() + longest[c.duration] ||
      typeof c.actionHash !== "string" || !/^v1:[0-9a-f]{64}$/.test(c.actionHash)) return null;
  return Object.freeze({ origin: a.origin, duration: c.duration });
}

type Copy = Record<SitePermission["duration"], string>;

const EN: Copy = {
  once: "An agent on your computer asks to read {site} one time.",
  task: "An agent on your computer asks to read pages of {site} until this task ends, 24 hours at most. You can end this on your computer at any time.",
};

// Every locale has every key; English is the fallback only for an unknown locale.
const COPY: Record<Locale, Copy> = {
  en: EN,
  tr: {
    once: "Bilgisayarındaki bir ajan {site} sitesini bir kez okumak istiyor.",
    task: "Bilgisayarındaki bir ajan, bu görev bitene kadar (en çok 24 saat) {site} sayfalarını okumak istiyor. Bunu istediğin zaman bilgisayarından sonlandırabilirsin.",
  },
  "es-419": {
    once: "Un agente en tu computadora pide leer {site} una sola vez.",
    task: "Un agente en tu computadora pide leer páginas de {site} hasta que termine esta tarea, 24 horas como máximo. Puedes terminarlo en tu computadora en cualquier momento.",
  },
  "pt-BR": {
    once: "Um agente no seu computador pede para ler {site} uma única vez.",
    task: "Um agente no seu computador pede para ler páginas de {site} até o fim desta tarefa, no máximo 24 horas. Você pode encerrar isso no computador a qualquer momento.",
  },
  de: {
    once: "Ein Agent auf deinem Computer möchte {site} einmal lesen.",
    task: "Ein Agent auf deinem Computer möchte Seiten von {site} lesen, bis diese Aufgabe endet, höchstens 24 Stunden. Du kannst das jederzeit am Computer beenden.",
  },
  fr: {
    once: "Un agent sur votre ordinateur demande à lire {site} une seule fois.",
    task: "Un agent sur votre ordinateur demande à lire des pages de {site} jusqu’à la fin de cette tâche, 24 heures au maximum. Vous pouvez y mettre fin sur votre ordinateur à tout moment.",
  },
  ja: {
    once: "コンピューター上のエージェントが {site} を1回だけ読み取る許可を求めています。",
    task: "コンピューター上のエージェントが、このタスクが終わるまで（最長24時間）{site} のページを読み取る許可を求めています。コンピューターでいつでも終了できます。",
  },
  ar: {
    once: "يطلب وكيل على حاسوبك قراءة {site} مرة واحدة.",
    task: "يطلب وكيل على حاسوبك قراءة صفحات {site} حتى تنتهي هذه المهمة، لمدة 24 ساعة كحد أقصى. يمكنك إنهاء ذلك من حاسوبك في أي وقت.",
  },
  it: {
    once: "Un agente sul tuo computer chiede di leggere {site} una sola volta.",
    task: "Un agente sul tuo computer chiede di leggere le pagine di {site} fino alla fine di questa attività, al massimo per 24 ore. Puoi interrompere in qualsiasi momento dal computer.",
  },
  ko: {
    once: "컴퓨터의 에이전트가 {site}을(를) 한 번 읽으려고 합니다.",
    task: "컴퓨터의 에이전트가 이 작업이 끝날 때까지(최대 24시간) {site}의 페이지를 읽으려고 합니다. 컴퓨터에서 언제든지 종료할 수 있습니다.",
  },
  id: {
    once: "Agen di komputermu meminta izin membaca {site} satu kali.",
    task: "Agen di komputermu meminta izin membaca halaman {site} sampai tugas ini selesai, paling lama 24 jam. Kamu bisa mengakhirinya di komputer kapan saja.",
  },
  pl: {
    once: "Agent na Twoim komputerze prosi o jednorazowe odczytanie {site}.",
    task: "Agent na Twoim komputerze prosi o odczytywanie stron {site} do końca tego zadania, najwyżej przez 24 godziny. Możesz to zakończyć na komputerze w każdej chwili.",
  },
  hi: {
    once: "आपके कंप्यूटर पर एक एजेंट {site} को एक बार पढ़ने की अनुमति माँग रहा है।",
    task: "आपके कंप्यूटर पर एक एजेंट यह कार्य समाप्त होने तक, अधिकतम 24 घंटे, {site} के पेज पढ़ने की अनुमति माँग रहा है। आप इसे कंप्यूटर पर कभी भी समाप्त कर सकते हैं।",
  },
  "zh-Hans": {
    once: "你电脑上的一个代理请求读取 {site} 一次。",
    task: "你电脑上的一个代理请求在此任务结束前（最长 24 小时）读取 {site} 的页面。你可以随时在电脑上终止。",
  },
};

/** The question in the user's language. The site is isolated, so it reads left to right in every language. */
export function sitePermissionCopy(permission: SitePermission, locale: Locale = getLocale()): string {
  return (COPY[locale] ?? EN)[permission.duration].replace("{site}", () => `⁦${permission.origin}⁩`);
}

export const SITE_PERMISSION_COPY_FOR_TESTS = COPY;
