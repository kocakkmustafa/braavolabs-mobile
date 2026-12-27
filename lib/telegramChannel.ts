import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { ApiError, apiFetch, OfflineBlockedError, SessionChangedError, type AuthSessionSnapshot } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { validTarget, type ChatAsk } from "./approvalTarget";

// AJS-10: the Telegram channel, phone side. Platform contract /telegram/v1 (its telegram.md):
// the chat only asks. A chat is linked with a one-use code this phone was given, and a job
// starts only after this phone showed the message and its plan and the person said yes here.

/** Build flag, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export function telegramChannelEnabled(): boolean {
  return process.env.EXPO_PUBLIC_TELEGRAM_CHANNEL === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
}

/** The server may hold the answer for 20 s while the job starts. */
const CONFIRM_TIMEOUT_MS = 45_000;
/** Says that this phone leaves the card when the question is still open. For a phone that does not, the server ends the question. */
const KEEPS_QUESTION = { "X-Braavo-Keeps-Question": "1" };
/** The plan may ask the account's own model, which gets 60 s there. */
const PLAN_TIMEOUT_MS = 75_000;
/** A signed decision must still reach the server in time. */
const DECIDE_MARGIN_MS = 15_000;

/**
 * unavailable: refused without a reason (channel off, phone session gone, not the owner).
 * company: the account does not own exactly one company. closed: the message is no longer open.
 * unconfirmed: a start was sent and may have happened. notStarted: the server refused the start for certain. blocked: the setting that blocks AI requests; nothing left the phone.
 * kept: the server refused the start for certain and the question stays open. changed: the same, and what would start is not what was shown.
 * connect: the server wants proof of this phone first (EK1-06); nothing was done.
 * password: the sign-in was renewed, which ended the phone session; nothing was done.
 */
export type TelegramFault = "auth" | "company" | "rate" | "unavailable" | "closed" | "unconfirmed" | "notStarted" | "kept" | "changed" | "blocked" | "password" | "connect" | "failed";
export class TelegramError extends Error {
  constructor(readonly code: TelegramFault) {
    super(code);
    this.name = "TelegramError";
  }
}

export type ChatLink = Readonly<{ linkedAt: string; expiresAt: string }>;
export type LinkCode = Readonly<{ code: string; url: string | null; until: number }>;
export type WaitingJob = Readonly<{ updateId: string; companyId: string; message: string; confirmBefore: number;
  /** It waits until the person answers, as long as the chat is linked; it is opened (`telegram.open`) before a yes. */
  waits: boolean;
}>;
/** Who would do a waiting job now. `shown`: the server's value for it, sent back with the yes. Null: this person can only refuse. */
export type OpenedJob = Readonly<{ job: WaitingJob; company: string | null; agent: string | null; shown: string | null }>;
export type WaitingDecision = ChatAsk & Readonly<{ approvalId: string }>;
export type JobPlan = Readonly<{
  planHash: string; title: string; goal: string; steps: readonly Readonly<{ title: string; needsApproval: boolean }>[];
  /** Null when the price of the model is not known: never shown as free. */
  cost: Readonly<{ low: number; high: number }> | null;
  needsApproval: boolean; warnings: readonly string[];
}>;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const time = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);
const amount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const bad = () => new TelegramError("failed");

function classify(e: unknown): Error {
  // The screen drops a result of an earlier session; nothing to show.
  if (e instanceof TelegramError || e instanceof SessionChangedError) return e;
  if (e instanceof OfflineBlockedError) return new TelegramError("blocked");
  if (e instanceof ApiError) {
    if (e.status === 401) return new TelegramError("auth");
    if (e.code === "CALLER_IDENTITY_REQUIRED") return new TelegramError("connect");
    if (e.status === 429) return new TelegramError("rate");
    if (e.status === 404) return new TelegramError("unavailable");
  }
  return bad();
}

/** A request that also proves the live phone session. Never repeated by itself. */
async function asPhone(path: string, body: object, expectedStatus: number, owner: AuthSessionSnapshot, phone: PhoneSession, timeoutMs?: number, more?: Record<string, string>) {
  const handle = phone.handle();
  const { token } = owner;
  if (!token || !handle || handle === token || phone.userId !== owner.userId || phone.tenantId !== owner.tenantId ||
      phone.generation !== owner.generation) throw new TelegramError("unavailable");
  try {
    return await apiFetch<unknown>("/telegram/v1" + path, {
      token, signal: phone.signal, method: "POST", body: JSON.stringify(body), timeoutMs,
      cache: "no-store", redirect: "error", expectedStatus, skipAuthRefresh: true,
      headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store", ...more },
    });
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) throw e;
    // The access token ran out. An ordinary read renews it (or says that the sign-in is over); this request is not repeated.
    await telegram.link(token);
    throw new TelegramError("password");
  }
}

function parsePlan(raw: unknown): JobPlan | null {
  if (!isRecord(raw)) throw bad();
  if (raw.intent === "chat") return null;
  const { card, planHash } = raw;
  if (raw.intent !== "job" || typeof planHash !== "string" || !/^v1:[a-f0-9]{64}$/.test(planHash) || !isRecord(card) ||
      !text(card.title, 200) || !text(card.goal, 500) || !Array.isArray(card.steps) || !card.steps.length ||
      !isRecord(card.estimate) || !isRecord(card.estimate.costUsd) ||
      !Array.isArray(card.warnings) || !card.warnings.every(w => typeof w === "string")) throw bad();
  const steps = card.steps.map(step => {
    if (!isRecord(step) || !text(step.title, 200) || typeof step.needsApproval !== "boolean") throw bad();
    return { title: step.title, needsApproval: step.needsApproval };
  });
  const { low, high } = card.estimate.costUsd;
  const known = card.estimate.priced === true && amount(low) && amount(high) && low <= high;
  return {
    planHash, title: card.title, goal: card.goal, steps, cost: known ? { low, high } : null,
    needsApproval: (card.risk !== "low" && card.risk !== "medium") || steps.some(s => s.needsApproval),
    warnings: card.warnings as string[],
  };
}

function parseJob(j: unknown, waits: boolean): WaitingJob {
  if (!isRecord(j) || !validTarget(j.updateId) || !validTarget(j.companyId) || !text(j.message, 8000) ||
      Number.isNaN(time(j.confirmBefore))) throw bad();
  return { updateId: j.updateId, companyId: j.companyId, message: j.message, confirmBefore: time(j.confirmBefore), waits };
}

export const telegram = {
  async link(token: string): Promise<ChatLink | null> {
    try {
      const raw = await apiFetch<unknown>("/telegram/v1/link", { token, cache: "no-store" });
      if (!isRecord(raw)) throw bad();
      if (raw.link === null) return null;
      if (!isRecord(raw.link) || Number.isNaN(time(raw.link.linkedAt)) || Number.isNaN(time(raw.link.expiresAt))) throw bad();
      return { linkedAt: raw.link.linkedAt as string, expiresAt: raw.link.expiresAt as string };
    } catch (e) { throw classify(e); }
  },

  async unlink(token: string, mayReplay: () => boolean): Promise<void> {
    try {
      await apiFetch<unknown>("/telegram/v1/link", { token, method: "DELETE", cache: "no-store", canReplayAfterRefresh: mayReplay });
    } catch (e) { throw classify(e); }
  },

  /** A new code replaces the earlier one. Whoever sends it to the bot links their own chat, so it is shown only on this phone. */
  async code(owner: AuthSessionSnapshot, phone: PhoneSession): Promise<LinkCode> {
    const asked = Date.now();
    try {
      const raw = await asPhone("/link", {}, 201, owner, phone);
      if (!isRecord(raw) || typeof raw.code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw.code) ||
          typeof raw.expiresInSeconds !== "number" || !(raw.expiresInSeconds > 0 && raw.expiresInSeconds <= 600)) throw bad();
      const { code, url } = raw;
      if (url !== null && (typeof url !== "string" || !/^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\?start=[A-Za-z0-9_-]{43}$/.test(url) ||
          !url.endsWith("=" + code))) throw bad();
      return { code: code as string, url, until: asked + raw.expiresInSeconds * 1000 };
    } catch (e) {
      throw e instanceof ApiError && e.status === 409 ? new TelegramError("company") : classify(e);
    }
  },

  async waiting(owner: AuthSessionSnapshot, phone: PhoneSession): Promise<{ jobs: WaitingJob[]; decisions: WaitingDecision[]; more: boolean }> {
    try {
      // `waits`: this phone opens a question before its yes. A server without the waiting way ignores it.
      const raw = await asPhone("/pending", { waits: true }, 200, owner, phone);
      if (!isRecord(raw) || !Array.isArray(raw.jobs) || !Array.isArray(raw.decisions)) throw bad();
      const waits = raw.waits === true;
      return {
        more: waits && raw.more === true,
        jobs: raw.jobs.map(j => parseJob(j, waits)),
        decisions: raw.decisions.map(d => {
          if (!isRecord(d) || !validTarget(d.updateId) || !validTarget(d.approvalId) ||
              (d.decision !== "APPROVED" && d.decision !== "REJECTED") || Number.isNaN(time(d.confirmBefore))) throw bad();
          return { updateId: d.updateId, approvalId: d.approvalId, decision: d.decision, until: time(d.confirmBefore) - DECIDE_MARGIN_MS };
        }),
      };
    } catch (e) { throw classify(e); }
  },

  /** A waiting question as it stands now. Decides nothing. */
  async open(owner: AuthSessionSnapshot, phone: PhoneSession, job: WaitingJob): Promise<OpenedJob> {
    try {
      const raw = await asPhone("/open", { updateId: job.updateId }, 200, owner, phone);
      const now = parseJob(raw, true);
      if (!isRecord(raw) || now.updateId !== job.updateId) throw bad();
      const { company, agent, shown } = raw;
      if ((company !== null && !text(company, 1000)) || (agent !== null && !text(agent, 1000)) ||
          (shown !== null && (typeof shown !== "string" || !/^[a-f0-9]{64}$/.test(shown) || !company || !agent))) throw bad();
      return { job: now, company, agent, shown };
    } catch (e) { throw e instanceof ApiError && e.status === 404 ? new TelegramError("closed") : classify(e); }
  },

  /** Says no: the question ends and nothing starts. */
  async decline(owner: AuthSessionSnapshot, phone: PhoneSession, job: WaitingJob): Promise<void> {
    try {
      const raw = await asPhone("/decline", { updateId: job.updateId }, 200, owner, phone);
      if (!isRecord(raw) || raw.status !== "DECLINED") throw bad();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) throw new TelegramError("closed");
      // An earlier yes made the job, and its answer never came.
      if (e instanceof ApiError && e.status === 409) throw new TelegramError("unconfirmed");
      throw classify(e);
    }
  },

  /** The plan of the message, or null when it asks for no job. Creates nothing. */
  async plan(token: string, job: WaitingJob): Promise<JobPlan | null> {
    try {
      return parsePlan(await apiFetch<unknown>("/jobs/plan", {
        token, method: "POST", cache: "no-store", timeoutMs: PLAN_TIMEOUT_MS, body: JSON.stringify({ message: job.message, workspaceId: job.companyId }),
      }));
    } catch (e) { throw classify(e); }
  },

  /** Says yes to exactly the shown message and plan, and for a waiting question to who does it (`shown`). The server starts the job through the ordinary start, with its limits and budget. */
  async confirm(owner: AuthSessionSnapshot, phone: PhoneSession, job: WaitingJob, plan: JobPlan, current: () => boolean, shown?: string): Promise<void> {
    const messageDigest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, job.message);
    if (!current()) throw bad();
    let reply: unknown;
    try {
      reply = await asPhone("/confirm", {
        updateId: job.updateId, companyId: job.companyId, messageDigest, planHash: plan.planHash, confirmed: true, ...(shown ? { shown } : {}),
      }, 201, owner, phone, CONFIRM_TIMEOUT_MS, KEEPS_QUESTION);
    } catch (e) {
      // 404 also answers a request the HTTP stack sent a second time, so it does not say "not started".
      if (e instanceof ApiError && e.status === 404) throw new TelegramError("closed");
      if (e instanceof ApiError && e.status === 422) throw new TelegramError(shown || e.code === "NOT_STARTED_OPEN" ? "kept" : "notStarted");
      // These come before anything is stored. Everything else may follow a started job.
      if (e instanceof TelegramError || e instanceof OfflineBlockedError || e instanceof SessionChangedError ||
          (e instanceof ApiError && [400, 401, 403, 426, 429].includes(e.status))) throw classify(e);
      throw new TelegramError("unconfirmed");
    }
    if (!isRecord(reply) || reply.status !== "STARTED") throw new TelegramError("unconfirmed");
  },
};
