import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { queueBadgeText, serverExpired } from "./decisionQueue";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { getAuthSessionSnapshot, getTabDecisions, useAppStore } from "./store";
import { useFocusPoll } from "./useFocusPoll";

/** One page is enough: beyond it the badge says "99+". */
const PAGE = 100;

/**
 * MOB-08: how many approvals wait for a decision, for the navigation badge. null = no badge. Behind DECISION_QUEUE_V2:
 * with the flag off nothing is requested. Only what the last read proved is shown: a failed read removes the badge, and a
 * decision made in this app leaves the count at once.
 */
export function useQueueBadge(): string | null {
  const token = useAppStore((s) => s.token);
  const generation = useAppStore((s) => s.sessionGeneration);
  const [page, setPage] = useState<{ generation: number; ids: string[]; more: boolean } | null>(null);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    if (!token) return;
    const ticket = ++sequence.current;
    const current = () => ticket === sequence.current && getAuthSessionSnapshot().generation === generation;
    try {
      const { approvals, nextCursor } = await api.listApprovalsPage(token, "PENDING", null, PAGE);
      if (!current()) return;
      const settled = getTabDecisions().settled;
      const ids = new Set(approvals.filter((a) => !serverExpired(a) && !settled.has(a.id)).map((a) => a.id));
      setPage({ generation, ids: [...ids], more: nextCursor !== null });
    } catch (e) {
      if (current()) setPage(null);
      throw e; // Not a success for useFocusPoll; it asks again at its next turn.
    }
  }, [token, generation]);
  useFocusPoll(load, { intervalMs: 30000, enabled: DECISION_QUEUE_V2 });

  useEffect(() => getTabDecisions().subscribe((id) => {
    setPage((p) => (p?.ids.includes(id) ? { ...p, ids: p.ids.filter((x) => x !== id) } : p));
  }), [generation]);

  return DECISION_QUEUE_V2 && token && page?.generation === generation ? queueBadgeText(page.ids.length, page.more) : null;
}
