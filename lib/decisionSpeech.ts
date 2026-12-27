import type { ApprovalDecision } from "./approvalDecision";
import { decisionConsequences } from "./decisionConsequences";
import { decisionHintCopy } from "./decisionHintCopy";
import { approvalCardKind } from "./decisionQueue";
import { t } from "./i18n";
import type { Approval } from "./inboxModel";

/** SEAL-2: what Approve or Deny on this card does, read out after its name. Only our own words, never a text of the card. */
export function decisionHint(card: Pick<Approval, "type" | "amountUsd">, decision: ApprovalDecision): string | undefined {
  const no = decision === "REJECTED";
  if (card.type === "SITE_PERMISSION") return no ? decisionHintCopy("siteNo") : undefined;
  // A question that came cut has only its Deny.
  if (approvalCardKind(card) === "answer") return no ? t("approvals.consequence.reject.cancel") : undefined;
  const effect = decisionConsequences(card);
  return effect ? t(no ? effect.reject : effect.approve) : undefined;
}

/** What was recorded and what follows, once the server confirmed it. A card that does not say what follows gets the first part only. */
export function decisionSaid(card: Pick<Approval, "type" | "amountUsd">, decision: ApprovalDecision): string {
  const word = t(decision === "APPROVED" ? "status.approved" : "status.rejected");
  const effect = decisionHint(card, decision);
  return effect && effect !== t("approvals.consequence.unknown") ? `${word}. ${effect}` : word;
}
