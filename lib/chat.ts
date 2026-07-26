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
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Cost line: sub-cent costs still read as a real number, never "$0.00". */
export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

/** Assistant meta line — omits pieces the server didn't send. */
export function answerMeta(raw: CascadeAnswer): string {
  const parts = [str(raw.provider), str(raw.model)].filter(Boolean);
  parts.push(formatCost(num(raw.totalCostUsd)));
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
