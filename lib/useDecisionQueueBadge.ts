import { useEffect, useState } from "react";
import { api } from "./api";
import { countApprovals } from "./inboxModel";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { decisionQueueBadge, shouldRefreshBadge, type DecisionQueueBadge } from "./decisionQueue";

const NONE: DecisionQueueBadge = { count: 0, text: undefined };

/**
 * BRA-241 PR-3: the Approvals badge. Flag off: never asks the server and always returns "no badge".
 * Flag on: reads the existing approvals and `stuck` runs endpoints (first page each) once when the
 * surface becomes focused/open; there is no background timer. A failed read keeps the last number.
 */
export function useDecisionQueueBadge(token: string | null | undefined, focused: boolean): DecisionQueueBadge {
  const [badge, setBadge] = useState<DecisionQueueBadge>(NONE);
  const refresh = shouldRefreshBadge({ v2: DECISION_QUEUE_V2, token, focused });
  useEffect(() => {
    if (!refresh || !token) return;
    let live = true;
    void (async () => {
      try {
        const [groups, stuck] = await Promise.all([api.inboxApprovalGroups(token, null), api.inboxRuns(token, "stuck")]);
        if (!live) return;
        const waiting = countApprovals(groups.groups, (a) => a.status === "EXPIRED");
        setBadge(decisionQueueBadge({ waiting, stuck: stuck.runs.length }));
      } catch {
        // Keep the last number: a badge that disappears on a network blip would hide waiting work.
      }
    })();
    return () => {
      live = false;
    };
  }, [refresh, token]);
  return DECISION_QUEUE_V2 ? badge : NONE;
}
