/**
 * BRA-241 / MOB-08: what approving or rejecting an approval will do, shown BEFORE the user decides.
 * Pure: no react-native/i18n. Shown only while DECISION_QUEUE_V2 is on.
 *
 * Source: the approval `type` the server already sends and the platform's POST /approvals/{id}/decide
 * behaviour (approval/router.ts). No new server field is needed. Rules:
 * - Only what the server does for that type is stated, no more. The run may already have moved on
 *   (stopped, finished); then the server leaves it alone, so the text speaks of a waiting run.
 * - A payload with no type (older server) gets an explicit "unknown" line, never a guessed outcome.
 * - A missing, unreadable or zero amount is "unknown", never shown as $0.
 */
import { approvalCardKind } from "./decisionQueue";
import { approvalAmount, type Approval } from "./inboxModel";

export type ConsequenceKey =
  | "approvals.consequence.approve.resume"
  | "approvals.consequence.approve.spend"
  | "approvals.consequence.approve.external"
  | "approvals.consequence.approve.handoff"
  | "approvals.consequence.reject.cancel"
  | "approvals.consequence.reject.handoff"
  | "approvals.consequence.reject.sandbox"
  | "approvals.consequence.reject.site"
  | "approvals.outside.yes"
  | "approvals.outside.no"
  | "approvals.consequence.unknown";

export type ConsequenceAmount = { kind: "known"; usd: number } | { kind: "unknown" };

export interface DecisionConsequences {
  approve: ConsequenceKey;
  reject: ConsequenceKey;
  /** Only for SPEND. */
  amount: ConsequenceAmount | null;
}

const UNKNOWN = "approvals.consequence.unknown" as const;

/** What the question before a no says where a no does not stop the work. Null: the usual sentence holds. */
export function rejectKeepsRun(type: string | null | undefined): ConsequenceKey | null {
  switch (type) {
    case "HANDOFF": return "approvals.consequence.reject.handoff";
    case "SANDBOX_ESCAPE": return "approvals.consequence.reject.sandbox";
    case "SITE_PERMISSION": return "approvals.consequence.reject.site";
    default: return null;
  }
}

/** null = this card offers no approve/reject choice (answer or open-only), so there is nothing to pre-state. */
export function decisionConsequences(a: Pick<Approval, "type" | "amountUsd">): DecisionConsequences | null {
  if (approvalCardKind(a) !== "decide") return null;
  switch (a.type) {
    case "SPEND": {
      const usd = approvalAmount(a);
      return {
        approve: "approvals.consequence.approve.spend",
        reject: "approvals.consequence.reject.cancel",
        amount: usd === null ? { kind: "unknown" } : { kind: "known", usd },
      };
    }
    case "EXTERNAL_CONTROL":
      return { approve: "approvals.consequence.approve.external", reject: "approvals.consequence.reject.cancel", amount: null };
    case "HANDOFF":
      return { approve: "approvals.consequence.approve.handoff", reject: "approvals.consequence.reject.handoff", amount: null };
    case "SANDBOX_ESCAPE":
      return { approve: "approvals.consequence.approve.resume", reject: "approvals.consequence.reject.sandbox", amount: null };
    case "OUTSIDE_ASK":
      return { approve: "approvals.outside.yes", reject: "approvals.outside.no", amount: null };
    case "SITE_PERMISSION":
      return null; // read and signed on its own screen; a no only leaves the site unread
    default:
      // No type: an older server payload; the outcome is not in the data.
      return { approve: UNKNOWN, reject: UNKNOWN, amount: null };
  }
}
