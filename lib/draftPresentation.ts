import type { Company, Draft } from "./api";

/**
 * All of a draft, sign for sign. Prisma Draft.content is JSON, while older clients may have stored text.
 * `text`: the message with its hashtags. `tags`: a list of tags of which one or more are stored without a "#", as they are
 * stored. `rest`: every other field, and a value of another shape, as exact JSON.
 */
export function draftContent(content: unknown): { text: string | null; tags?: string; rest: string | null } {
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
  // Written as they are stored; tags that would not read as such (a space in one, another shape) stay in the JSON.
  const stored = rest.hashtags;
  const tags = Array.isArray(stored) && stored.every((tag) => typeof tag === "string" && /^\S{1,65}$/u.test(tag)) ? stored.join(" ") : null;
  if (tags !== null) delete rest.hashtags;
  const signed = tags !== null && (stored as string[]).every((tag) => /^#[^#]+$/u.test(tag));
  if (tags && signed) lines.push(tags);
  return {
    text: lines.join("\n") || null,
    ...(tags && !signed ? { tags } : {}),
    rest: Object.keys(rest).length ? json(rest) : null,
  };
}

/** The time stored with the draft, if that is a time. */
export const draftTime = ({ scheduledAt }: Pick<Draft, "scheduledAt">): string | null =>
  typeof scheduledAt === "string" && Number.isFinite(Date.parse(scheduledAt)) ? scheduledAt : null;

/** What a draft's time is. No draft goes out by itself at it, so only a sent one has a time without a reservation. */
export const draftTimeKey = (status: Draft["status"]) =>
  status === "APPROVED" ? "drafts.approvedTime" : status === "PUBLISHED" ? "drafts.sentTime" : "drafts.wishedTime";

/** What was stored with a draft beside its content, and a channel or time the card cannot draw as such. Null: nothing. */
export function draftExtras(draft: Pick<Draft, "scheduledAt" | "metadata"> & { channel?: string | null }): string | null {
  const { metadata } = draft;
  const scheduledAt = draft.scheduledAt && !draftTime(draft) ? draft.scheduledAt : null;
  const channel = draft.channel && draft.channel.length > 100 ? draft.channel : null;
  const empty = metadata === null || metadata === undefined || (typeof metadata === "object" && Object.keys(metadata).length === 0);
  const extras = { ...(channel ? { channel } : {}), ...(scheduledAt ? { scheduledAt } : {}), ...(empty ? {} : { metadata }) };
  return Object.keys(extras).length ? JSON.stringify(extras, null, 2) : null;
}

/** Only active workspaces may approve or publish pending content. */
export function canDecideDraft(status: Draft["status"], companyStatus: Company["status"] | undefined): boolean {
  return status === "PENDING" && companyStatus === "ACTIVE";
}

/**
 * Outbound email to CRM contacts is switched off: the server refuses `send: true` with 422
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
