import type { AuthSessionSnapshot, RunDetail } from "./api";
import type { Approval, ApprovalsPage } from "./inboxModel";

// Separate from the decision queue rollout. Enable only after device review.
export const APPROVAL_PUSH_DETAIL =
  process.env.EXPO_PUBLIC_APPROVAL_PUSH_DETAIL === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
// Requires the server's APPROVAL_EXPIRY_NOTIFICATIONS readback.
export const APPROVAL_EXPIRY_HISTORY = process.env.EXPO_PUBLIC_APPROVAL_EXPIRY_HISTORY === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

export function validTarget(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

type ReadPage = (status: "PENDING" | "EXPIRED", cursor: string | null) => Promise<ApprovalsPage>;

// A notification is just a locator. Only a current, authenticated list can
// supply the card, its run, and its expiry. Bound broken cursor chains.
export async function findApprovalTarget(id: string, read: ReadPage, current: () => boolean): Promise<Approval | null> {
  if (!validTarget(id)) return null;
  for (const status of ["PENDING", "EXPIRED"] as const) {
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      if (!current()) return null;
      const page: ApprovalsPage = await read(status, cursor);
      if (!current()) return null;
      const matches = page.approvals.filter(row => row.id === id);
      if (matches.length) {
        const row = matches[0];
        if (matches.length !== 1 || row.status !== status || !validTarget(row.runId) ||
            row.run?.id !== row.runId || !validTarget(row.run.pipeline?.id) ||
            !validTarget(row.run.pipeline.company?.id)) throw new Error("Invalid approval target");
        return row;
      }
      cursor = page.nextCursor;
      if (cursor) {
        if (seen.has(cursor) || seen.size >= 99) throw new Error("Invalid approval pagination");
        seen.add(cursor);
      }
    } while (cursor);
  }
  return null;
}

// A route may mount after an account switch. Bind it to the tap in memory
// without putting user IDs, tokens or approval content into navigation.
type Tap = Pick<AuthSessionSnapshot, "generation" | "tenantId" | "userId"> & { id: string; tap: string; chat?: ChatAsk };
/** The Telegram message in which the person asked for this decision (AJS-10). It decides nothing: the review and the signature are the same. */
export type ChatAsk = Readonly<{ updateId: string; decision: "APPROVED" | "REJECTED"; until: number }>;
let sequence = 0;
let latest: Tap | null = null;
export function bindApprovalTap(id: string, owner: AuthSessionSnapshot, chat?: ChatAsk) {
  const { userId, tenantId, generation } = owner;
  latest = validTarget(id) && owner.token && userId && tenantId && Number.isSafeInteger(generation)
    ? { id, userId, tenantId, generation, tap: String(++sequence), chat } : null;
  return latest?.tap ?? null;
}

/** The chat no longer asks: its link ended, or its one answer left the phone. The review itself stays open.
 * `open`: the messages that still wait; one of these stays. */
export function endChatAsk(open: readonly string[] = []) {
  if (latest?.chat && !open.includes(latest.chat.updateId)) latest = { ...latest, chat: undefined };
}

/** The message this decision answers, while it is in time and asks for this same choice; otherwise the ordinary route is used. */
export function chatAsk(id: string, owner: AuthSessionSnapshot, choice: string) {
  const chat = latest && matchesApprovalTap(id, owner, latest.tap) ? latest.chat : undefined;
  return chat?.decision === choice && Date.now() < chat.until ? chat.updateId : null;
}

export function matchesApprovalTap(id: string, owner: AuthSessionSnapshot, tap: unknown) {
  return !!owner.token && latest?.id === id && latest.tap === tap && latest.userId === owner.userId &&
    latest.tenantId === owner.tenantId && latest.generation === owner.generation;
}

// GET /runs/:id contains additional identifiers beyond the generic mobile DTO.
// Never render the raw run or use its metadata as the change preview.
type RunEvidence = RunDetail & {
  pipelineId?: string;
  pipeline?: { companyId?: string; company?: { id?: string; tenantId?: string } };
};
type DecisionEvidence = NonNullable<RunDetail["approvals"]>[number] & {
  runId?: string; tenantId?: string | null; decidedBy?: string | null; decidedAt?: string | null;
  metadata?: { closedBy?: string };
};

function matchesRun(row: Approval, run: RunEvidence, tenantId: string) {
  const pipeline = row.run?.pipeline;
  if (!pipeline || run?.id !== row.runId || run.pipelineId !== pipeline.id ||
      run.pipeline?.id !== pipeline.id || run.pipeline?.companyId !== pipeline.company?.id ||
      run.pipeline?.company?.id !== pipeline.company?.id || run.pipeline?.company?.tenantId !== tenantId ||
      !Array.isArray(run.approvals)) return false;
  const matches = run.approvals.filter(item => item?.id === row.id);
  const item: DecisionEvidence = matches[0];
  if (matches.length !== 1 || item.runId !== row.runId || typeof row.type !== "string" || !row.type || item.type !== row.type ||
      (item.tenantId != null && item.tenantId !== tenantId)) return false;
  // #614 projects swept system rejections as EXPIRED only in the approval feed.
  return item.status === row.status || (row.status === "EXPIRED" && item.status === "REJECTED" &&
    item.decidedBy === null && typeof item.decidedAt === "string" && Number.isFinite(Date.parse(item.decidedAt)) &&
    item.metadata?.closedBy === "system:expiry");
}

type TargetReads = Pick<typeof import("./api").api, "me" | "listApprovalsPage" | "getRun">;

export async function readApprovalTarget(id: string, owner: AuthSessionSnapshot, api: TargetReads, current: () => boolean,
  accepts?: (row: Approval) => boolean) {
  const { token, tenantId, userId } = owner;
  if (!token || !tenantId || !userId || !validTarget(id) || !current()) return null;
  const me = await api.me(token);
  if (!current() || me?.id !== userId || me.tenant?.id !== tenantId) return null;
  const row = await findApprovalTarget(id, (status, cursor) =>
    api.listApprovalsPage(token, status, cursor, 100), current);
  if (!row || !current() || (accepts && !accepts(row))) return null;
  const run = await api.getRun(token, row.runId);
  return current() && matchesRun(row, run, tenantId) ? row : null;
}
