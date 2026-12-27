import { contentCut, normalizeApprovalDetails } from "./inboxModel";
import { t } from "./i18n";
import { AppState, Platform } from "react-native";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useNavigation } from "expo-router";
import { api, type Approval } from "./api";
import type { ApprovalDecision } from "./approvalDecision";
import { blockedKey, decideCard } from "./approvalOpen";
import { siteOnlyNo } from "./phoneSite";
import { useApprovalPhone } from "../components/ApprovalPhone";
import { announceCommand } from "./announceCommand";
import { decisionSaid } from "./decisionSpeech";
import { approvalCardKind } from "./decisionQueue";
import { withOfflineFallback } from "./offlineFallback";
import { getTabDecisions, getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";
import { useApprovalDecision, type DecisionFeedback } from "./useApprovalDecision";

export function approvalAccessDenied(error: unknown): boolean {
  return !!error && typeof error === "object" && "status" in error && (error.status === 401 || error.status === 403);
}

// Only a clearly low-risk card can skip owner verification. INPUT is a
// separate answer flow. Paired reviews always require their own ES256 signer.
function needsVerification(card: Approval) {
  const details = normalizeApprovalDetails(card.details);
  return details.risk !== "low" || details.reversible === false ||
    (card.amountUsd != null && !/^0+(\.0+)?$/.test(String(card.amountUsd))) ||
    card.type === "SANDBOX_ESCAPE" || card.type === "EXTERNAL_CONTROL" || card.type === "OUTSIDE_ASK";
}

let prompting = false;
export async function verifyOwner() {
  if (prompting || AppState.currentState !== "active" ||
      (Platform.OS !== "ios" && Platform.OS !== "android")) return false;
  // AndroidX cannot combine strong biometrics with device credentials
  // on API 28–29. Never downgrade to a weaker biometric class.
  if (Platform.OS === "android" && (!Number.isInteger(Platform.Version) || Platform.Version < 30)) return false;
  prompting = true;
  try {
    const auth = require("expo-local-authentication") as typeof import("expo-local-authentication");
    const result = await auth.authenticateAsync({
      promptMessage: t("approvals.approveTitle"),
      biometricsSecurityLevel: "strong",
      disableDeviceFallback: false,
      requireConfirmation: true,
    });
    if (result.success !== true) return false;
    // Face ID can return just before iOS becomes active again.
    if (Platform.OS === "ios" && (AppState.currentState as string) === "inactive") {
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); sub.remove(); resolve(); };
        const timer = setTimeout(finish, 1500);
        const sub = AppState.addEventListener("change", finish);
      });
    }
    return AppState.currentState === "active";
  } catch { return false; }
  finally { prompting = false; }
}

/** Bind the native confirmation to the exact pending card the operator saw. */
/** The same card, also when only the server's switch to waiting cards came between two reads (it adds these fields). */
const sameCard = (was: string, now: Approval): boolean => {
  if (was === JSON.stringify(now)) return true;
  const old = JSON.parse(was) as Approval;
  const plain = (card: Approval) => JSON.stringify({ ...card, openEnded: undefined, shown: undefined, expiresAt: undefined });
  return now.openEnded === true && !old.openEnded && !old.shown && plain(old) === plain(now);
};

export function useTabApprovalDecision(cards: Approval[], feedback: DecisionFeedback & {
  onBackground: () => void;
  /** Nothing was sent: this is the card now. `closed`: the server took it away, and `text` says why. */
  onLook: (card: Approval, closed: boolean, text: string) => void;
}) {
  /** What to do with a card whose yes was not sent. Said on the card, until the next decision on it. */
  const [look, setLook] = useState<{ id: string; key: string } | null>(null);
  const navigation = useNavigation();
  const paired = useApprovalPhone();
  const phone = useRef(paired);
  phone.current = paired;
  const generation = useAppStore(s => s.sessionGeneration);
  const visit = useRef(0);
  const visible = useRef(new Map<string, { content: string }>());
  const { onBackground } = feedback;
  useLayoutEffect(() => {
    const retire = () => { visit.current++; };
    const unsubscribe = navigation.addListener("blur", retire);
    return () => { retire(); unsubscribe(); };
  }, [navigation, generation]);

  useLayoutEffect(() => {
    const background = AppState.addEventListener("change", state => {
      if (state !== "background") return;
      visit.current++;
      visible.current.clear();
      onBackground();
    });
    return () => background.remove();
  }, [onBackground]);

  useLayoutEffect(() => {
    // An unchanged poll keeps its identity. Removal and reappearance start a new one.
    const next = new Map<string, { content: string }>();
    for (const card of cards) {
      if (card.status !== "PENDING") continue;
      const content = JSON.stringify(card);
      const previous = visible.current.get(card.id);
      next.set(card.id, previous && sameCard(previous.content, card) ? Object.assign(previous, { content }) : { content });
    }
    visible.current = next;
  }, [cards]);

  // A refresh can resume between a poll response and React's commit. Retire
  // stale cards immediately, but only a committed render may enable new ones.
  const reconcile = useCallback((rows: Approval[], partial = false) => {
    const incoming = new Map(rows.map(row => [row.id, row]));
    for (const [id, entry] of visible.current) {
      const row = incoming.get(id);
      if (row ? !sameCard(entry.content, row) : !partial) visible.current.delete(id);
    }
  }, []);

  // Polls and pagination can still contain a row after its decision commits.
  const shared = getTabDecisions();
  const settledIds = shared.settled;
  useLayoutEffect(() => {
    const remove = feedback.onSettled;
    if (!remove) return;
    return shared.subscribe(id => {
      if (getAuthSessionSnapshot().generation === generation) remove(id, DECISION_QUEUE_V2 && shared.expired.has(id));
    });
  }, [shared, generation, feedback.onSettled]);
  const pendingOnly = useCallback((rows: Approval[]) => rows.flatMap(row => {
    if (!settledIds.has(row.id)) return [row];
    return DECISION_QUEUE_V2 && shared.expired.has(row.id) ? [{ ...row, status: "EXPIRED" as const }] : [];
  }), [settledIds, shared]);
  const submit = useApprovalDecision({
    shared,
    ...feedback,
    onRecorded: (decision, id, note) => {
      // The card goes away without a word. Said for a yes or a no, not for an answer to a question.
      const card = cards.find(row => row.id === id);
      if (card && note === undefined && navigation.isFocused() && AppState.currentState === "active") announceCommand(decisionSaid(card, decision));
    },
    scopeKey: generation,
    captureSession: getAuthSessionSnapshot,
    isSessionCurrent: owner => !!owner.token && isAuthSessionCurrent(owner),
    request: async (id, decision, note, eligible) => {
      setLook(null);
      const answer = await withOfflineFallback(async opts => {
        const card = cards.find(row => row.id === id);
        if (!card || !eligible()) throw new Error("Approval no longer available");
        const signedIn = () => {
          const { token } = getAuthSessionSnapshot();
          if (!token || !eligible()) throw new Error("Approval no longer available");
          return token;
        };
        // An answer (`note`) is never opened first; `decideCard` opens only a yes, before the person proves who they are.
        return decideCard<Approval, unknown>(card, decision, (cardId, shown) => api.openApproval(signedIn(), cardId, shown, { ...opts, canReplayAfterRefresh: eligible }),
          async (now, window) => {
            signedIn();
            const gated = decision === "APPROVED" && note === undefined && needsVerification(now);
            if (gated && (!await verifyOwner() || AppState.currentState !== "active")) {
              throw new Error(t("approvals.decideFailed"));
            }
            return api.decideApproval(signedIn(), id, decision, note, { ...opts, ...(window ? { window } : {}), canReplayAfterRefresh: () => !gated && eligible() });
          });
      });
      if (!answer.ran) return answer;
      const outcome = answer.result;
      if (outcome.kind === "sent") return { ran: true, result: outcome.result };
      if (eligible()) {
        // The same reason as the card gives (`useOnlyNo`): on the phone that can allow it, not "another device".
        const why = !outcome.closed && outcome.card.onlyNo ? siteOnlyNo(outcome.card, phone.current, getAuthSessionSnapshot()) : null;
        const text = t(why ? blockedKey(why) : outcome.say);
        if (!outcome.closed) {
          if (!outcome.card.onlyNo) setLook({ id, key: outcome.say });
          announceCommand(text);
        }
        feedback.onLook(outcome.card, outcome.closed, text);
      }
      return { ran: false };
    },
  });

  const prepareDecision = (id: string, decision: ApprovalDecision, note?: string) => {
    const card = cards.find(row => row.id === id);
    const original = visible.current.get(id);
    const revision = visit.current;
    const consent = useAppStore.getState().aiConsentAt;
    const kind = card && approvalCardKind(card);
    // A question that is not here as a whole takes no answer, only a no without a note; no other card that is cut takes a yes.
    const fits = !!card && (contentCut(card) ? decision === "REJECTED" && note === undefined && (kind === "decide" || kind === "answer")
      : kind === (note === undefined ? "decide" : "answer"));
    const valid = fits && original && original.content === JSON.stringify(card) && navigation.isFocused();
    const eligible = () => !!valid && visit.current === revision && navigation.isFocused() &&
      visible.current.get(id) === original && !!original &&
      (note === undefined || (!!consent && useAppStore.getState().aiConsentAt === consent));
    return () => submit(id, decision, note, eligible);
  };
  return { prepareDecision, reconcile, pendingOnly, look };
}
