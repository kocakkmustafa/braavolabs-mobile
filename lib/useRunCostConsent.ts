import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { api, ApiError, type AuthSessionSnapshot } from "./api";
import {
  approveOffer, buildOffer, checkApproval, limitChanged, parseQuoteReply, type CostConsent, type Offer, type RunCostQuote,
} from "./runCostConsent";
import { runCostCopy } from "./runCostConsentCopy";
import { isAuthSessionCurrent, useAppStore } from "./store";
import type { LaunchBudget } from "./templateLaunch";

// MAL-02: the part every start by a person shares: read the quote, show it, take the answer, build the exact consent.
// The screens keep their own locks, eligibility rules and way of showing a text.

type AskCost = (offer: Offer) => Promise<boolean>;
interface Question { offer: Offer; resolve: (ok: boolean) => void }

/**
 * The open cost offer of one screen. Leaving (blur, unmount, sign-out, another account) closes the sheet and answers
 * "not approved", so the waiting start always ends and its lock is released. An answer belongs to the offer it was
 * drawn with: a press on a closed or replaced sheet does nothing.
 */
export function useRunCostConsent(owner: AuthSessionSnapshot, navigation: { addListener(name: "blur", listener: () => void): () => void }) {
  const [shown, setShown] = useState<Question | null>(null);
  const open = useRef<Question | null>(null);
  const settle = useCallback((question: Question | null, ok: boolean) => {
    if (!question || open.current !== question) return;
    open.current = null;
    setShown(null);
    question.resolve(ok);
  }, []);
  useLayoutEffect(() => {
    const leave = () => settle(open.current, false);
    const offBlur = navigation.addListener("blur", leave);
    const offSession = useAppStore.subscribe(() => { if (!isAuthSessionCurrent(owner)) leave(); });
    return () => { offBlur(); offSession(); };
  }, [navigation, owner, settle]);
  useLayoutEffect(() => () => settle(open.current, false), [settle]);
  const askCost: AskCost = useCallback(offer => new Promise<boolean>(resolve => {
    settle(open.current, false);
    const question = { offer, resolve };
    open.current = question;
    setShown(question);
  }), [settle]);
  return {
    askCost,
    sheet: { offer: shown?.offer ?? null, onApprove: () => settle(shown, true), onCancel: () => settle(shown, false) },
  };
}

interface QuoteRequest {
  token: string;
  pipelineId: string;
  /** Still the same visit, person and AI consent as at the tap. */
  eligible: () => boolean;
  /** From withOfflineFallback. */
  opts?: { forceCloud?: boolean };
  budget?: LaunchBudget;
}

async function readQuote({ token, pipelineId, eligible, opts, budget }: QuoteRequest): Promise<RunCostQuote | null> {
  return parseQuoteReply(await api.costQuote(token, pipelineId, { ...opts, canReplayAfterRefresh: eligible, budget }), pipelineId)?.quote ?? null;
}

/** Quote, sheet and approval. Without `consent` nothing may start; `text` says why, null when there is nothing to say (cancelled or left). */
export async function confirmRunCost(askCost: AskCost, request: QuoteRequest): Promise<
  { consent: CostConsent; quote: RunCostQuote } | { consent: null; text: string | null }
> {
  const { pipelineId, eligible } = request;
  const quote = await readQuote(request);
  if (!eligible()) return { consent: null, text: null };
  if (!quote) return { consent: null, text: runCostCopy("unreadable") };
  const offer = buildOffer(quote, Date.now());
  if (!(await askCost(offer)) || !eligible()) return { consent: null, text: null };
  const approval = approveOffer(offer);
  if (checkApproval(approval, offer, pipelineId, Date.now()) !== "ok") return { consent: null, text: runCostCopy("expired") };
  return { consent: approval.consent, quote };
}

/**
 * After a refused start with a consent (never resent on its own): the text when the limit moved or cannot be read any
 * more; null for any other refusal, which keeps its usual text. The new limit is shown on the person's next start.
 */
export async function refusedCostText(e: unknown, approved: RunCostQuote, request: QuoteRequest): Promise<string | null> {
  // Only a refusal of the consent itself: the id of a quote also moves with time, so any other refusal would read as "changed".
  if (!(e instanceof ApiError) || !e.code?.startsWith("cost-consent-")) return null;
  const verdict = limitChanged(approved, await readQuote(request).catch(() => null));
  return verdict === "same" ? null : runCostCopy(verdict);
}
