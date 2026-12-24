import type { Company, Draft } from "./api";

/**
 * All of a draft, sign for sign. Prisma Draft.content is JSON, while older clients may have stored text.
 * `text`: the message with its hashtags. `rest`: every other field, and a value of another shape, as exact JSON.
 */
export function draftContent(content: unknown): { text: string | null; rest: string | null } {
  const json = (value: unknown) => JSON.stringify(value, null, 2) ?? null;
  if (content === null || content === undefined) return { text: null, rest: null };
  if (typeof content === "string" && content) return { text: content, rest: null };
  if (typeof content !== "object" || Array.isArray(content)) return { text: null, rest: json(content) };

  const rest = { ...content } as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof rest.body === "string" && rest.body) {
    lines.push(rest.body);
    delete rest.body;
  }
  // Written as they are stored; tags that would not read as such stay in the JSON.
  const tags = rest.hashtags;
  if (Array.isArray(tags) && tags.length > 0 && tags.every((tag) => typeof tag === "string" && /^#[^\s#]{1,64}$/u.test(tag))) {
    lines.push(tags.join(" "));
    delete rest.hashtags;
  }
  return { text: lines.join("\n") || null, rest: Object.keys(rest).length ? json(rest) : null };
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
