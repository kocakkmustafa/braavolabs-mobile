import { onlyNoOf } from "./approvalOpen";
/**
 * BRA-P0-04f — Gelen kutusu (4 kova) saf modeli. react-native/i18n bağımlılığı YOK.
 *
 * Kaynak: platform `packages/core/src/types/job.ts` (kovalar, JobReceipt), `ui/lib/inboxParse.ts`
 * (ayrıştırıcılar) ve API gerçeği (`approval/list-select.ts`, `run/router.ts`).
 * Ayrıştırıcılar beklenmeyen şekilde FIRLATIR: sessiz boş liste yok; ekran hata + "Yeniden dene" gösterir.
 */

import { isOutside, outsideAsk } from "./outsideAsk";
import { mediaIdOf } from "./keptMedia";

/** Web `/inbox` ile birebir aynı kova adları ve sırası (sunucu `GET /runs?bucket=`). */
export const INBOX_BUCKETS = ["working", "needs_approval", "done", "stuck"] as const;
export type InboxBucket = (typeof INBOX_BUCKETS)[number];

export type JobState =
  | "DRAFT" | "PLANNED" | "READY" | "RUNNING" | "NEEDS_APPROVAL"
  | "RESUMING" | "PAUSED" | "FAILED" | "CANCELLED" | "COMPLETED";

export interface InboxRun {
  id: string;
  pipelineId: string;
  status: string;
  state: JobState | null;
  resultStatus: "VERIFIED" | "UNVERIFIED" | null;
  trigger?: string | null;
  costUsd?: number | string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  heartbeatAt?: string | null;
  createdAt: string;
  updatedAt: string;
  bucket: InboxBucket | null;
  pipeline?: { id: string; name: string; company?: { id: string; name: string } | null } | null;
}
export interface InboxRunsPage { missingCursor?: true; runs: InboxRun[]; nextCursor: string | null }

export interface InboxArtifact {
  kind: "email" | "social_post" | "message" | "content";
  title?: string;
  body: string;
  /** Only the latest draft of the workspace: nothing ties it to this approval, so it is never shown as its content. */
  guessed?: boolean;
  /** An older server says only this: content of a "draft" is always the latest draft of the workspace. */
  source?: "draft" | "action";
  /** The server sent only the beginning. */
  cut?: boolean;
  /** What the agent asked for does not fit the stored contact or sequence any more. */
  changed?: boolean;
  /** The input fields of the pending action that are shown here. */
  shows?: string[];
  /** A kept picture or video that goes with this; only the file says which. */
  mediaId?: string;
}

/** Whether the content shown is only a recent draft that nothing ties to the approval. */
export const isGuessed = (artifact: InboxArtifact): boolean => !!artifact.guessed || artifact.source === "draft";

/** The input fields of the pending action whose values the server keeps to itself; `more`: how many it does not even name. Null: none. */
export function hiddenFields(a: Pick<Approval, "details" | "artifact">): { names: string; more: number } | null {
  if (!isObj(a.details)) return null;
  const structured = a.details.dataTransferStructured;
  const raw = isObj(structured) && structured.kind === "input_fields" && Array.isArray(structured.fields) ? structured.fields : [];
  const named = raw.filter((field): field is string => typeof field === "string" && field.length > 0);
  const own = a.artifact && !isGuessed(a.artifact) ? a.artifact : null;
  // An older server does not say which fields it took. With two of a kind it can be either: then neither counts as shown.
  const first = (fields: string[]) => { const found = fields.filter(field => named.includes(field)); return found.length === 1 ? found[0]! : ""; };
  let shown = !own ? [] : Array.isArray(own.shows) ? own.shows
    : [own.title ? first(["subject", "title"]) : "", first(["body", "content", "message", "post", "text", "prompt", "draftBody"])];
  // The kept picture or video is drawn on the card (components/KeptMedia.tsx).
  if (mediaIdOf(own)) shown = [...shown, "mediaId"];
  const hidden = named.filter(field => !shown.includes(field));
  // A field that is shown but not named was counted with the unnamed ones.
  const more = typeof a.details.unlistedFields === "number" ? a.details.unlistedFields - shown.filter(field => field && !named.includes(field)).length : 0;
  return hidden.length || more > 0 ? { names: hidden.join(", "), more: Math.max(0, more) } : null;
}

const cutBehind = (value: unknown, length: number) => typeof value === "string" && value.length > length && value.endsWith("…");
/** Nobody approves content of which only the beginning is here. An older server only ends it with a sign, behind a fixed length.
 * The same rule as on the web (platform `packages/ui/lib/approvalReading.ts`). */
export function contentCut(a: Pick<Approval, "artifact" | "additionalText" | "type" | "details" | "descriptionCut" | "outsideAsk" | "onlyNo" | "siteQuestion">): boolean {
  if (onlyNoOf(a as Parameters<typeof onlyNoOf>[0])) return true;
  const { artifact, additionalText } = a;
  // The question itself is longer than what the server sends.
  if (a.descriptionCut) return true;
  // What an escape would reach is not here at all: a stored target that the server could not read.
  if (a.type === "SANDBOX_ESCAPE" && !escapeTexts(a).target) return true;
  // An outside program that asks without its name or its words: nobody knows what the yes would be to.
  if (isOutside(a) && !outsideAsk(a)) return true;
  // The agent's own words of a sandbox escape. An older server cut them at 200 without a sign.
  if (cutBehind(additionalText, 2_000) || additionalText?.length === 200) return true;
  if (!artifact || isGuessed(artifact)) return false;
  return !!artifact.cut || !!artifact.changed || (!artifact.shows && (cutBehind(artifact.body, 8_000) || cutBehind(artifact.title, 300)));
}

/** The whole question of an agent on the run page: an older server put only its first 2,000 characters into the description. */
export function wholeQuestion(a: { description?: string | null; metadata?: unknown }): string {
  const question = isObj(a.metadata) ? a.metadata.question : null;
  const start = a.description ?? "";
  return typeof question === "string" && question.length > start.length && question.startsWith(start) ? question : start;
}

export type ApprovalArtifact = InboxArtifact;

export type ApprovalRisk = "low" | "medium" | "high";

/** BRA-UX-API-01/01c: GET /approvals satırındaki OPSİYONEL `details` (platform `core/types/approval.ts`). */
export interface ApprovalDetails {
  risk: ApprovalRisk | null;
  permissions: string[] | null;
  dataTransfer: string[] | null;
  reversible: boolean | null;
  /** Something of the two lists is not in here: the card says so, and nothing is approved on this part alone. */
  cut?: true;
}

const DETAIL_MAX_ITEMS = 10;
const DETAIL_MAX_LEN = 200;

const detailList = (v: unknown, full: boolean): { items: string[] | null; cut: boolean } => {
  if (!Array.isArray(v)) return { items: null, cut: false };
  const read = v.filter((s): s is string => typeof s === "string" && s.trim().length > 0);
  const items = full ? read : read.slice(0, DETAIL_MAX_ITEMS).map((s) => s.slice(0, DETAIL_MAX_LEN));
  // With no readable item at all the row says "Unknown".
  return items.length === 0 ? { items: null, cut: false }
    : { items, cut: read.length < v.length || items.length < read.length || items.some((s, i) => s !== read[i]) };
};

/** What is transferred, from the fields beside the server's sentence. Undefined for an older server and for another kind. */
function structuredData(s: unknown): unknown {
  if (!isObj(s)) return undefined;
  const pair = (a: unknown, b: unknown, between: string) => typeof a === "string" && a ? [typeof b === "string" && b ? a + between + b : a] : undefined;
  return s.kind === "input_fields" ? s.fields
    : s.kind === "external_control" ? pair(s.connectionId, s.targetId, " · ")
    : s.kind === "handoff" ? pair(s.provider, s.model, " / ") : undefined;
}

/**
 * Eski sunucu (alan yok), bozuk gövde ya da bilinmeyen değer → ilgili alan null ("Bilinmiyor").
 * Asla fırlatmaz: `details` opsiyoneldir, eksikliği ekranı bozmaz. `reversible` yalnız boolean.
 * `full`: every readable item in its whole length, for the card on which the whole approval is read.
 */
export function normalizeApprovalDetails(raw: unknown, full = false): ApprovalDetails {
  if (!isObj(raw)) return { risk: null, permissions: null, dataTransfer: null, reversible: null };
  const risk = raw.risk === "low" || raw.risk === "medium" || raw.risk === "high" ? raw.risk : null;
  const permissions = detailList(raw.permissions, full);
  // The server's sentence has words of one language: the fields behind it say the same to everybody.
  const own = detailList(structuredData(raw.dataTransferStructured), full);
  const dataTransfer = own.items ? own : detailList(raw.dataTransfer, full);
  return {
    risk,
    permissions: permissions.items,
    dataTransfer: dataTransfer.items,
    reversible: typeof raw.reversible === "boolean" ? raw.reversible : null,
    ...(permissions.cut || dataTransfer.cut ? { cut: true as const } : {}),
  };
}

/** What a sandbox escape reaches, in full, and the words the agent added. The description and the details carry only a
 * shortened line. Null: the server sent none. */
export function escapeTexts(a: Pick<Approval, "details" | "additionalText">): { target: string | null; agentText: string | null } {
  const structured = isObj(a.details) ? a.details.dataTransferStructured : null;
  const target = isObj(structured) && structured.kind === "sandbox_escape" ? structured.target : null;
  const text = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
  return { target: text(target), agentText: text(a.additionalText) };
}

/** GET /approvals satırı (list-select.ts `projectApprovalRow`): `metadata` yalnız `toolName`. */
export interface Approval {
  id: string;
  runId: string;
  type?: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  description: string | null;
  /** Prisma Decimal JSON'da string gelebilir. */
  amountUsd: number | string | null;
  createdAt: string;
  expiresAt?: string | null;
  metadata: { toolName?: string };
  /** YALNIZ düz liste modunda gelir (list-select.ts: `run.pipeline.company.name`); `?groupBy=run` gövdesinde `run` ayıklanır (approval/router.ts), orada koşu adı `group.runTitle`dır. */
  run?: { id?: string; pipeline?: { id?: string; name?: string; company?: { id?: string; name?: string } | null } | null } | null;
  artifact?: InboxArtifact | null;
  /** Opsiyonel (eski sunucuda yok); okurken `normalizeApprovalDetails(a.details)` kullan. */
  details?: unknown;
  /** Only sandbox escapes: the agent's own words. Read with `escapeTexts`. */
  additionalText?: string | null;
  /** The question is longer than what the server sends (20,000 characters). */
  descriptionCut?: boolean;
  /** Only OUTSIDE_ASK: who asks and what. Read with `outsideAsk`. */
  outsideAsk?: unknown;
  /** OTO-02: waits until a person decides. Absent on every other card and from an older server. */
  openEnded?: boolean;
  /** The value of a waiting card; goes back unchanged when it is opened for a yes. */
  shown?: string;
  /** OTO-02: a site question that waits (type SITE_PERMISSION). Read with `onlyNoOf` and phoneSite.ts. */
  siteQuestion?: { surface: string; mine: boolean };
  /** Why a question comes a second time. Read with `askedAgainKey`. */
  askedAgain?: unknown;
  /** Why the server closed the card itself. Read with `goneKey`. */
  gone?: string;
  /** Ours (approvalOpen.ts): why only a no is possible. Gone as soon as the list is read again. */
  onlyNo?: string;
}
export interface InboxApprovalGroup { runId: string; runTitle: string | null; approvals: Approval[] }
export interface InboxApprovalGroupsPage { groups: InboxApprovalGroup[]; nextCursor: string | null }
export interface ApprovalsPage { approvals: Approval[]; nextCursor: string | null }

export type ReceiptEvidenceKind = "diff" | "test" | "pr" | "artifact" | "log";
/** GET /runs/:id/receipt (run/receipt.ts `toJobReceiptDto`). */
export interface JobReceipt {
  id: string;
  runId: string;
  tenantId: string;
  outcome: JobState;
  resultStatus: "VERIFIED" | "UNVERIFIED" | null;
  costUsd: number | null;
  evidence: Array<{ kind: ReceiptEvidenceKind; ref: string; ok?: boolean }>;
  approvalIds: string[];
  contentHash: string;
  createdAt: string;
}

export class InboxShapeError extends Error {
  constructor(what: string) {
    super(`Unexpected ${what} response shape`);
    this.name = "InboxShapeError";
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const cursorOf = (v: unknown, what: string): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  throw new InboxShapeError(what);
};
const checkApprovals = (list: unknown[], what: string): Approval[] => {
  for (const a of list) {
    if (!isObj(a) || typeof a.id !== "string" || typeof a.runId !== "string") throw new InboxShapeError(what);
  }
  return list as Approval[];
};

/** GET /runs → `{ runs, nextCursor }` GÖVDEDE (X-Next-Cursor başlığı YOK). */
export function parseRunsPage(raw: unknown): InboxRunsPage {
  if (!isObj(raw) || !Array.isArray(raw.runs)) throw new InboxShapeError("runs");
  for (const r of raw.runs) {
    if (!isObj(r) || typeof r.id !== "string" || typeof r.status !== "string") throw new InboxShapeError("runs");
  }
  return { ...(raw.nextCursor === undefined ? { missingCursor: true as const } : {}), runs: raw.runs as InboxRun[], nextCursor: cursorOf(raw.nextCursor, "runs") };
}

/** GET /approvals?groupBy=run → `{ groups, nextCursor }` GÖVDEDE. */
export function parseApprovalGroupsPage(raw: unknown): InboxApprovalGroupsPage {
  if (!isObj(raw) || !Array.isArray(raw.groups)) throw new InboxShapeError("approval groups");
  const groups = raw.groups.map((g): InboxApprovalGroup => {
    if (!isObj(g) || typeof g.runId !== "string" || !Array.isArray(g.approvals)) throw new InboxShapeError("approval groups");
    return {
      runId: g.runId,
      runTitle: typeof g.runTitle === "string" ? g.runTitle : null,
      approvals: checkApprovals(g.approvals, "approval groups"),
    };
  });
  return { groups, nextCursor: cursorOf(raw.nextCursor, "approval groups") };
}

/** GET /approvals (düz) → gövde DİZİ; imleç `X-Next-Cursor` BAŞLIĞINDA (yoksa/boşsa son sayfa). */
export function parseApprovalsFlat(raw: unknown, headerCursor: string | null): ApprovalsPage {
  if (!Array.isArray(raw)) throw new InboxShapeError("approvals");
  return { approvals: checkApprovals(raw, "approvals"), nextCursor: headerCursor && headerCursor.length > 0 ? headerCursor : null };
}

// Expired approvals also remain in REJECTED. Never infer expiry from age,
// a push, or absence from the pending queue.
export function rejectedHistory(previous: Approval[], rejected: Approval[], expired: Approval[]): Approval[] {
  const rows = new Map(previous.map(row => [row.id, row]));
  for (const [status, page] of [["REJECTED", rejected], ["EXPIRED", expired]] as const) {
    for (const row of page) {
      const prior = rows.get(row.id);
      if (row.status !== status || !row.id || !row.runId || (prior && prior.runId !== row.runId)) {
        throw new InboxShapeError("approvals");
      }
      if (!prior || status === "EXPIRED") rows.set(row.id, row);
    }
  }
  return [...rows.values()];
}

export function parseReceipt(raw: unknown): JobReceipt {
  if (!isObj(raw) || typeof raw.id !== "string" || typeof raw.runId !== "string" || typeof raw.outcome !== "string") {
    throw new InboxShapeError("receipt");
  }
  return { ...(raw as unknown as JobReceipt), evidence: Array.isArray(raw.evidence) ? (raw.evidence as JobReceipt["evidence"]) : [] };
}

/** Receipt ucu 404 + `receipt_not_found` = henüz makbuz yok (hata değil). */
export function receiptFailureKind(err: unknown): "none" | "error" {
  const e = err as { status?: unknown; message?: unknown } | null;
  return e && e.status === 404 && e.message === "receipt_not_found" ? "none" : "error";
}

/** true=doğrulandı, false=doğrulanmadı, null=durum yok. */
export function receiptVerified(r: Pick<JobReceipt, "resultStatus">): boolean | null {
  return r.resultStatus === "VERIFIED" ? true : r.resultStatus === "UNVERIFIED" ? false : null;
}

/** Tutar (Decimal string olabilir); geçersiz/≤0 → null (içerik onayında "$0" gösterme). */
export function approvalAmount(a: Pick<Approval, "amountUsd">): number | null {
  if (a.amountUsd === null || a.amountUsd === undefined || a.amountUsd === "") return null;
  const n = Number(a.amountUsd);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A connector action with a price: the outside service does it and sends the bill, so the approved amount is no limit for it
 * (web: `lib/approvalReading.ts`). An amount that cannot be read is no reason to leave the sentence out. */
export function outsideBills(a: Pick<Approval, "metadata" | "amountUsd">): boolean {
  const tool: unknown = a.metadata?.toolName;
  return typeof tool === "string" && tool.startsWith("mcp_") && Number(a.amountUsd ?? 0) !== 0;
}

/** Bekleyen onayların toplam tutarı (yalnız geçerli tutarlar). */
export function totalAmount(list: Approval[]): number {
  return list.reduce((s, a) => s + (approvalAmount(a) ?? 0), 0);
}

/** `skip` (decision queue v2): rows no longer waiting for anyone (server-closed) are not counted. */
export function countApprovals(groups: InboxApprovalGroup[], skip?: (a: Approval) => boolean): number {
  return groups.reduce((n, g) => n + (skip ? g.approvals.filter((a) => !skip(a)).length : g.approvals.length), 0);
}

/** Aynı kimlikli satırı tekrarlamadan birleştirir (sayfa sınırı kayması). */
export function mergeById<T extends { id: string }>(old: T[], inc: T[]): T[] {
  const seen = new Set(old.map((x) => x.id));
  return [...old, ...inc.filter((x) => !seen.has(x.id))];
}

/** Aynı koşunun grubu sayfalar arasında bölünebilir; onay kimliğine göre birleştirir. */
export function mergeApprovalGroups(old: InboxApprovalGroup[], inc: InboxApprovalGroup[]): InboxApprovalGroup[] {
  const out = old.map((g) => ({ ...g, approvals: [...g.approvals] }));
  for (const g of inc) {
    const hit = out.find((o) => o.runId === g.runId);
    if (hit) hit.approvals = mergeById(hit.approvals, g.approvals);
    else out.push({ ...g, approvals: [...g.approvals] });
  }
  return out;
}

/** Karar sonrası onayı çıkarır; boşalan grup düşer. */
export function removeApproval(groups: InboxApprovalGroup[], id: string): InboxApprovalGroup[] {
  return groups
    .map((g) => ({ ...g, approvals: g.approvals.filter((a) => a.id !== id) }))
    .filter((g) => g.approvals.length > 0);
}
