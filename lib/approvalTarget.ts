import type { Approval, ApprovalsPage } from "./inboxModel";

// Separate from the decision queue rollout. Enable only after device review.
export const APPROVAL_PUSH_DETAIL = false;
// Requires the server's APPROVAL_EXPIRY_NOTIFICATIONS readback.
export const APPROVAL_EXPIRY_HISTORY = false;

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
            (row.run?.id != null && row.run.id !== row.runId)) throw new Error("Invalid approval target");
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
