import { decideFailureKind } from "./decisionQueue";
import { useCallback, useEffect, useMemo } from "react";
import type { createTabDecisions } from "./tabDecisions";
import { parseApprovalDecision, type ApprovalDecision } from "./approvalDecision";

interface Options<Session> extends DecisionFeedback {
  scopeKey: string | number;
  shared?: ReturnType<typeof createTabDecisions>;
  captureSession: () => Session;
  isSessionCurrent: (session: Session) => boolean;
  request: (id: string, decision: ApprovalDecision, note: string | undefined, eligible: () => boolean) => Promise<{ ran: false } | { ran: true; result: unknown }>;
}

export interface DecisionFeedback {
  onBusy?: (id: string, busy: boolean) => void;
  /** Retire pending rows for the same owner, even after leaving the tab. */
  onSettled?: (id: string, expired: boolean) => void;
  onCommit?: (id: string) => void;
  onSuccess?: (decision: ApprovalDecision) => void;
  /** The server recorded it and nothing went wrong. Also when a refresh took the card away before the answer came. */
  onRecorded?: (decision: ApprovalDecision, id: string, note?: string) => void;
  /** `why`: the server's reason (`errorReason`), for `saidHandoff`. */
  onBlocked: (reason?: string, why?: unknown) => void;
  onError: (error: unknown, id: string) => void;
}

/** One submission per committed card; feedback belongs to the mounted session. */
export function useApprovalDecision<Session>(options: Options<Session>) {
  const scope = useMemo(() => ({
    owner: options.captureSession(), active: false,
    inFlight: options.shared?.inFlight ?? new Set<string>(), settled: options.shared?.settled ?? new Set<string>(),
  }), [options.scopeKey, options.captureSession, options.shared]);
  useEffect(() => {
    scope.active = true;
    return () => { scope.active = false; };
  }, [scope]);

  return useCallback(async (id: string, decision: ApprovalDecision, note?: string, valid: () => boolean = () => true) => {
    const callbacks = options;
    const current = () => scope.active && callbacks.isSessionCurrent(scope.owner);
    const eligible = () => current() && valid();
    if (!eligible() || scope.inFlight.has(id) || scope.settled.has(id)) return;
    scope.inFlight.add(id);
    callbacks.onBusy?.(id, true);
    try {
      const response = await callbacks.request(id, decision, note, eligible);
      if (!response.ran) return;
      const outcome = parseApprovalDecision(response.result, decision);
      // A committed decision must never be submitted again, including claimFailed.
      // The sending screen may have unmounted while its sibling is still visible.
      if (callbacks.shared) {
        if (callbacks.isSessionCurrent(scope.owner)) callbacks.shared.commit(id);
      } else {
        scope.settled.add(id);
      }
      if (current() && !outcome.claimFailed) callbacks.onRecorded?.(decision, id, note);
      const cardThere = eligible();
      if (cardThere) callbacks.onCommit?.(id);
      // A takeover that could not start is said even when a reload took the card away before the answer came.
      if (outcome.claimFailed) { if (current()) callbacks.onBlocked(outcome.error, outcome.errorReason); }
      else if (cardThere) callbacks.onSuccess?.(decision);
    } catch (error) {
      // #635 may reject the pending row before the hourly sweep updates lists.
      const failure = decideFailureKind(error);
      const notify = eligible();
      if (failure !== "other" && callbacks.isSessionCurrent(scope.owner)) {
        if (callbacks.shared) callbacks.shared.commit(id, failure === "expired");
        else scope.settled.add(id);
      }
      if (notify) callbacks.onError(error, id);
    } finally {
      scope.inFlight.delete(id);
      if (current()) callbacks.onBusy?.(id, false);
    }
  }, [scope, options]);
}
