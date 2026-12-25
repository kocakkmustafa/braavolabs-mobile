import type { AuthSessionSnapshot } from "./api";
import { apiFetch } from "./api";
import { APPROVAL_PUSH_DETAIL } from "./approvalTarget";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { externalAutomationEnabled, type ExternalControlView } from "./externalAutomation";
import { externalCopy } from "./externalAutomationCopy";

// OTO-02. A waiting n8n pause or resume answered with this phone's own key (platform phone-control.ts, tool
// external_control.n8n.v1). The phone asks for a grant of its own, then reviews and signs it on /approval/<p16 id>.
// No flag of its own: closed while the approval screen or the automation cards are off, and while the server refuses it
// (404) the ordinary answer on the card stays the way.
export const PHONE_CONTROL_TOOL = "external_control.n8n.v1";

export type PhoneControl = Readonly<{ action: "PAUSE" | "RESUME"; targetId: string }>;

const id = /^[a-zA-Z0-9_-]{1,128}$/;
const session = /^[a-zA-Z0-9_:-]{1,200}$/;
const KEYS = ["action", "approvalId", "binding", "connectionId", "localActionId", "localTaskId", "relaySessionId", "revision", "runId", "runStepId", "targetId"];

/** The control the signed bytes answer, or null for anything but the exact shape bound to this review. */
export function parsePhoneControl(input: unknown, bound: { actionId: string; approvalRunId: string }): PhoneControl | null {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).sort().join() !== KEYS.join()) return null;
  const i = input as Record<string, unknown>;
  if (!["approvalId", "runId", "connectionId", "targetId", "runStepId"].every(k => typeof i[k] === "string" && id.test(i[k] as string)) ||
      (i.approvalId as string).startsWith("p16_") || i.localTaskId !== i.approvalId || i.localActionId !== bound.actionId ||
      // A separate waiting run, never the run the control belongs to.
      i.runId === bound.approvalRunId || !bound.approvalRunId.startsWith("pex_") ||
      typeof i.relaySessionId !== "string" || !session.test(i.relaySessionId) ||
      typeof i.binding !== "string" || !/^[\x21-\x7e]{1,512}$/.test(i.binding) ||
      typeof i.revision !== "string" || !/^[a-f0-9]{64}$/.test(i.revision) ||
      (i.action !== "PAUSE" && i.action !== "RESUME")) return null;
  return Object.freeze({ action: i.action, targetId: i.targetId as string });
}

/** What the signature does, in the user's language. The target is isolated, so it reads left to right in every language. */
export function phoneControlCopy({ action, targetId }: PhoneControl): string {
  return `${externalCopy(action === "PAUSE" ? "pause" : "resume")}: ⁦${targetId}⁩\n${externalCopy("signNotice")}`;
}

/** Whether the card offers the phone's own key: a paired phone that can sign, for the two actions the server carries. */
export function canSignControl(view: ExternalControlView, phone: PhoneSession | null, owner: AuthSessionSnapshot): phone is PhoneSession {
  return APPROVAL_PUSH_DETAIL && externalAutomationEnabled() && (view.action === "PAUSE" || view.action === "RESUME") &&
    !!phone && !!phone.confirmDecision && phoneMatches(phone, owner);
}

/** The grant to review and sign, or null. It decides nothing. When its time to sign is over, asking again gives a new one. */
export async function askPhoneControl(view: ExternalControlView, owner: AuthSessionSnapshot, phone: PhoneSession): Promise<string | null> {
  const handle = phone.handle();
  if (!owner.token || !id.test(view.approvalId) || typeof handle !== "string" || !/^[a-f0-9]{64}$/.test(handle) || handle === owner.token) return null;
  try {
    const reply = await apiFetch<{ approvalId?: unknown } | null>(`/approvals/${view.approvalId}/paired/control`, {
      token: owner.token, signal: phone.signal, method: "POST", body: "{}", cache: "no-store", redirect: "error", expectedStatus: 200,
      skipAuthRefresh: true, headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
    });
    const granted = reply?.approvalId;
    return typeof granted === "string" && /^p16_[a-f0-9-]{36}$/.test(granted) && phoneMatches(phone, owner) && phone.handle() === handle
      ? granted : null;
  } catch { return null; }
}
