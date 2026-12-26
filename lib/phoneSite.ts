import type { Approval, AuthSessionSnapshot } from "./api";
import { apiFetch } from "./api";
import { APPROVAL_PUSH_DETAIL } from "./approvalTarget";
import { onlyNoOf } from "./approvalOpen";
import { PHONE_APPROVAL_SESSIONS } from "./approvalPhone";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { PAIRING_INTAKE } from "./pairingIntake";
import { TRUSTED_DEVICES } from "./trustedDevices";

// OTO-02. A site question that waits for this phone (platform site-question-open.ts). The phone asks for a grant of its own for
// each try, then reviews and signs it on /approval/<p16 id> (sitePermission.ts). No flag of its own: the server marks the card.
const id = /^[a-zA-Z0-9_-]{1,128}$/;

/** Whether the card offers it: a question of this person that was asked on the phone, and a paired phone that can sign. */
export function canSignSite(card: Pick<Approval, "status" | "siteQuestion">, phone: PhoneSession | null, owner: AuthSessionSnapshot): phone is PhoneSession {
  return APPROVAL_PUSH_DETAIL && card.status === "PENDING" && card.siteQuestion?.surface === "phone" && card.siteQuestion.mine === true &&
    !!phone && !!phone.confirmDecision && phoneMatches(phone, owner);
}

/**
 * Why only a no is possible on the card, or null. A question for the phone can be allowed on this one too, but its session of five
 * minutes is over or not paired: then that is the reason, and Settings has both steps. Not in a build without those steps.
 */
export function siteOnlyNo(card: Approval, phone: PhoneSession | null, owner: AuthSessionSnapshot): string | null {
  const why = onlyNoOf(card);
  return why === "other_device" && card.status === "PENDING" && card.siteQuestion?.surface === "phone" && card.siteQuestion.mine === true &&
    APPROVAL_PUSH_DETAIL && PHONE_APPROVAL_SESSIONS && TRUSTED_DEVICES && PAIRING_INTAKE && !canSignSite(card, phone, owner) ? "phone_password" : why;
}

/** The grant to review and sign, or null: refused, or the computer that asked does not listen now. It decides nothing. */
export async function askPhoneSite(approvalId: string, owner: AuthSessionSnapshot, phone: PhoneSession): Promise<string | null> {
  const handle = phone.handle();
  if (!owner.token || !id.test(approvalId) || typeof handle !== "string" || !/^[a-f0-9]{64}$/.test(handle) || handle === owner.token) return null;
  try {
    const reply = await apiFetch<{ approvalId?: unknown } | null>(`/approvals/${approvalId}/paired/site`, {
      token: owner.token, signal: phone.signal, method: "POST", body: "{}", cache: "no-store", redirect: "error", expectedStatus: 200,
      skipAuthRefresh: true, headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
    });
    const granted = reply?.approvalId;
    return typeof granted === "string" && /^p16_[a-f0-9-]{36}$/.test(granted) && phoneMatches(phone, owner) && phone.handle() === handle
      ? granted : null;
  } catch { return null; }
}
