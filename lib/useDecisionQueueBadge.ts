import { useEffect, useState } from "react";
import { api } from "./api";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { shouldRefreshBadge, type DecisionQueueBadge } from "./decisionQueue";
import { startBadgeRefresh, visibleBadge, type BadgeSnapshot } from "./decisionQueueBadgeLoad";

const NONE: DecisionQueueBadge = { count: 0, text: undefined };

/**
 * BRA-241 PR-3: the Approvals badge. Flag off: never asks the server and always returns "no badge".
 * Flag on: reads the existing approvals and `stuck` runs endpoints (first page each) when the surface
 * becomes focused/open; no background timer. A stored number is shown only for the token it came from.
 */
export function useDecisionQueueBadge(token: string | null | undefined, focused: boolean): DecisionQueueBadge {
  const [snap, setSnap] = useState<BadgeSnapshot | null>(null);
  const refresh = shouldRefreshBadge({ v2: DECISION_QUEUE_V2, token, focused });
  useEffect(() => {
    if (!refresh || !token) return;
    return startBadgeRefresh(
      token,
      { groups: () => api.inboxApprovalGroups(token, null), stuck: () => api.inboxRuns(token, "stuck") },
      setSnap,
    );
  }, [refresh, token]);
  return DECISION_QUEUE_V2 ? visibleBadge(snap, token) : NONE;
}
