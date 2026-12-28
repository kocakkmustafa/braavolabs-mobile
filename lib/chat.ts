import { currency } from "./format";

/**
 * Mobile Chat (Ask) — pure core.
 *
 * The phone NEVER holds a provider key: chat goes through the cloud cascade
 * (POST /research/cascade), which resolves the tenant's own BYOK rows
 * server-side. So this module has no secrets and no I/O — just the message
 * model, the answer mapper and honest error text. The screen stays thin.
 */

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  /** Assistant only: "provider · model · $0.0123" meta line. */
  meta?: string;
  /** Assistant only: the answer of an earlier model of a question that was stopped. Always shown with that mark. */
  stopped?: true;
  /** Beside `stopped`: not a Stop ended the question, a further model failed. */
  failed?: true;
  at: number;
}

/** Shape of POST /research/cascade (TenantCascadeResult) — only what we show. */
export interface CascadeAnswer {
  answer?: unknown;
  provider?: unknown;
  model?: unknown;
  totalCostUsd?: unknown;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** Cost line: sub-cent costs still read as a real number, never "$0.00". */
export function formatCost(usd: unknown): string {
  const value = typeof usd === "number" || typeof usd === "string" ? usd : null;
  const n = Number(value);
  return currency(value, n === 0 ? 0 : Math.abs(n) < 0.01 ? 4 : 2);
}

function reportedPrice(value: unknown): string {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value))) return "—";
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n > 0 && n < 0.000001) return "<$0.000001";
  if (n > 0 && n < 0.0001) return currency(n, 6);
  return formatCost(n);
}

/** Assistant meta line — omits pieces the server didn't send. */
export function answerMeta(raw: CascadeAnswer): string {
  const parts = [str(raw.provider), str(raw.model)].filter(Boolean);
  parts.push(reportedPrice(raw.totalCostUsd));
  return parts.join(" · ");
}

/**
 * Map a cascade response to a message. An empty/missing answer becomes an
 * ERROR row, not a blank assistant bubble — a silent empty reply would read
 * as "the model had nothing to say" when the truth is a broken response.
 */
export function toAssistantMessage(
  raw: CascadeAnswer,
  now: number,
  emptyText: string,
): ChatMessage {
  const answer = str(raw.answer).trim();
  if (!answer) return { id: `m${now}`, role: "error", text: emptyText, at: now };
  return { id: `m${now}`, role: "assistant", text: answer, meta: answerMeta(raw), at: now };
}

/** The answer that was already there when a Stop ended the question or a further model failed; null when the server sent none. */
export function toStoppedMessage(error: unknown, now: number): ChatMessage | null {
  const raw = (error && typeof error === "object" ? (error as { stoppedAnswer?: unknown }).stoppedAnswer : null) as { text?: unknown; provider?: unknown; model?: unknown; failed?: unknown } | null | undefined;
  const text = str(raw?.text).trim();
  if (!text) return null;
  const meta = [str(raw?.provider), str(raw?.model)].filter(Boolean).join(" · ");
  return { id: `s${now}`, role: "assistant", text, ...(meta ? { meta } : {}), stopped: true, ...(raw?.failed === true ? { failed: true as const } : {}), at: now };
}

/**
 * Turn a failure into text the user can ACT on. The cascade returns 400 with a
 * "requires at least one configured AI provider" message when the tenant has no
 * BYOK row — the actionable answer is "add a key on desktop/web", not the raw
 * server sentence. Keys are managed off-phone, so we never offer an in-app fix
 * we don't have.
 */
export function chatErrorText(
  err: { status?: number; message?: string } | null | undefined,
  texts: { noProvider: string; offline: string; rateLimited: string; generic: string },
): string {
  const status = err?.status;
  const msg = (err?.message ?? "").toLowerCase();
  if (status === 400 && (msg.includes("provider") || msg.includes("key"))) return texts.noProvider;
  if (status === 429) return texts.rateLimited;
  if (status === 0 || status === undefined) return texts.offline;
  return texts.generic;
}

/**
 * REMOVED — comp 01's quick-action rows ("What needs my approval?",
 * "Summarize today's runs", "Where is my spend going?").
 *
 * They advertised tenant-aware answers this screen cannot produce.
 * `POST /research/cascade` takes `{ prompt }` and nothing else: no
 * workspaces, no runs, no approvals, no spend. Tapping "What needs my
 * approval?" on a live tenant returned a generic paragraph about identity
 * checks and credit-card approvals, with the model itself admitting it
 * lacked the information — while the dashboard one screen away knew the
 * answer was "0 pending" (seen live 2026-07-26).
 *
 * The screen now promises only what the endpoint delivers (see
 * `chat.intro` + `chat.scopeNote`). Restoring the quick actions means
 * first giving the cascade real context — a backend contract change, not
 * a UI one.
 */

// A capped message list cannot prove coverage. Only the latest authenticated
// response can supply a reply price. Never parse saved meta or sum attempts.
export function replyPrice(raw: CascadeAnswer): string | null {
  const usd = raw.totalCostUsd;
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0 || !str(raw.answer).trim()) return null;
  return reportedPrice(usd);
}

/** The small line under the chat. The chat's total is unknown here; once the server's own answer is shown, that one stands alone. */
export function chatUsageLine(t: (key: "chat.lastReply" | "chat.totalUnknown", vars?: Record<string, string>) => string, owner: number,
  latest: ChatMessage | undefined, receipt: { owner: number; message: ChatMessage; price: string | null } | null, totalAnswered = false): string {
  const total = totalAnswered ? [] : [t("chat.totalUnknown")];
  if (!receipt || receipt.owner !== owner || latest !== receipt.message || latest.role !== "assistant" || !receipt.price) return total.join("\n");
  return [t("chat.lastReply", { usd: receipt.price }), ...total].join("\n");
}
