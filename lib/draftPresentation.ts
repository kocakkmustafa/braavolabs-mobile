import type { Company, Draft } from "./api";

function nonemptyText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Prisma Draft.content is JSON, while older clients may have stored text. */
export function draftContentPreview(content: unknown): string | null {
  const legacyText = nonemptyText(content);
  if (legacyText) return legacyText;
  if (content === null || typeof content !== "object" || Array.isArray(content)) return null;

  const record = content as Record<string, unknown>;
  const body = nonemptyText(record.body);
  const hashtags = Array.isArray(record.hashtags)
    ? record.hashtags
        .filter((tag): tag is string => typeof tag === "string")
        .map((tag) => tag.trim())
        .filter((tag) => /^#?[^\s#]{1,64}$/u.test(tag))
        .slice(0, 8)
        .map((tag) => `#${tag.replace(/^#/, "")}`)
    : [];
  const tags = [...new Set(hashtags)].filter((tag) => !body?.includes(tag)).join(" ");
  return [body, tags || null].filter(Boolean).join("\n") || null;
}

/** Only active workspaces may approve or publish pending content. */
export function canDecideDraft(status: Draft["status"], companyStatus: Company["status"] | undefined): boolean {
  return status === "PENDING" && companyStatus === "ACTIVE";
}

/**
 * Outbound email to CRM contacts is switched off (legal finding B-06, founder
 * decision 2026-10-30): the server refuses `send: true` with 422
 * `EMAIL_SENDING_DISABLED`, and this build must not offer the action at all.
 *
 * Only the literal build-time value `EXPO_PUBLIC_OUTBOUND_EMAIL=true` turns the
 * "Send email" draft action back on; unset or anything else keeps it hidden.
 * Approving a draft without sending is unaffected.
 */
export function isOutboundEmailUiEnabled(value: string | undefined): boolean {
  return value === "true";
}

export const OUTBOUND_EMAIL_UI_ENABLED = isOutboundEmailUiEnabled(process.env.EXPO_PUBLIC_OUTBOUND_EMAIL);

/**
 * Only email has an implemented external delivery path in the server, and only
 * while outbound email is enabled for this build (see OUTBOUND_EMAIL_UI_ENABLED).
 */
export function canSendDraft(
  draft: Draft,
  companyStatus: Company["status"] | undefined,
  outboundEmailEnabled: boolean = OUTBOUND_EMAIL_UI_ENABLED,
): boolean {
  return outboundEmailEnabled && canDecideDraft(draft.status, companyStatus) && draft.type === "EMAIL";
}

/** A successful HTTP response alone cannot prove the requested transition. */
export function draftDecisionConfirmed(send: boolean, returnedStatus: Draft["status"]): boolean {
  return send ? returnedStatus === "PUBLISHED" : returnedStatus === "APPROVED";
}
