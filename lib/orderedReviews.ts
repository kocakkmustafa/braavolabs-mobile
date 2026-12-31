import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { budgetKey } from "./approvalOpen";
import { ApiError, apiFetch, OfflineBlockedError, type AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { parseReviewCard, parseReviewList, parseReviewView, type ReviewCard, type ReviewView, type Shown } from "./orderedReviewParse";
import { isOrderedInput, orderedPrefix } from "./orderedSigner";
import { canonicalJson } from "./callerStatement";
import { encodeText } from "./sealedCompanion";

/** Build flag, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export const orderedReviewsEnabled = () =>
  process.env.EXPO_PUBLIC_ORDERED_REVIEWS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

export type ReviewDecision = "APPROVED" | "REJECTED";
// signed: the server answered that it is recorded, or a later read shows it.
// failed: nothing was signed, or nothing was recorded.
// unknown: it was sent and no answer proves either.
/** A key of `approvals.waiting`: the last signature was not taken, for the budget of the run. */
export type SignOutcome = "signed" | "failed" | "unknown" | "approvals.waiting.noRoom" | "approvals.waiting.unreadable";

const root = "/pipelines/ordered-reviews";
const path = (runId: string) => {
  // One literal segment: an id from a link can never name another route.
  if (!/^[A-Za-z0-9_:-]{1,200}$/.test(runId)) throw new ApiError(404, "Not found");
  return `${root}/${runId}`;
};

export const loadReviews = async (token: string, signal: AbortSignal) =>
  parseReviewList(await apiFetch<unknown>(root, { token, signal, cache: "no-store" }));

export async function loadReview(token: string, runId: string, signal: AbortSignal): Promise<ReviewView> {
  const view = parseReviewView(await apiFetch<unknown>(`${path(runId)}/view`, { token, signal, cache: "no-store" }));
  if (view.runId !== runId) throw new Error("Another review");
  return view;
}

/** The part of a view that a card to sign carries too. */
function same(card: ReviewCard, shown: ReviewView) {
  const { runStatus: _run, state: _state, outdated: _old, changed: _changed, myTurn: _turn, expiresAt: _end, ...rest } = shown;
  return JSON.stringify(card) === JSON.stringify(rest);
}

const digestOf = (value: unknown) => bytesToHex(sha256(encodeText(canonicalJson(value))));

/**
 * Whether the text on the screen is the value its fingerprint names (platform ordered-review-view.ts `shown`): the text of
 * a string is the string itself, of everything else its indented JSON. A value that is cut or hidden says so on the
 * screen, and its fingerprint is of more than what is there.
 */
function isWhatItNames({ text, cut, redacted, sha256: named }: Shown): boolean {
  if (cut || redacted || named === null || digestOf(text) === named) return true;
  try { return digestOf(JSON.parse(text)) === named; } catch { return false; }
}
const showsWhatItNames = (card: ReviewCard) => [card.input, ...card.memory, ...card.connectors.map(c => c.parameters)].every(isWhatItNames);

const FIELDS = ["tenantId", "userId", "deviceId", "keyId", "sessionId", "runId", "approvalId", "actionId",
  "actionHash", "nonce", "expiresAtMs", "decision"] as const;
type Payload = Readonly<Record<(typeof FIELDS)[number], string | number>>;

/** What to sign, only when every field names this account, this key, this review and this choice. */
function payloadOf(raw: unknown, card: ReviewCard, owner: AuthSessionSnapshot, key: { deviceId: string; keyId: string }, decision: ReviewDecision) {
  const { challenge, expiresAt, sign } = raw as { challenge?: unknown; expiresAt?: unknown; sign?: Record<string, unknown> };
  const f = sign?.[decision] as Record<string, unknown> | undefined;
  if (typeof challenge !== "string" || typeof expiresAt !== "string" || !f || Object.keys(f).length !== FIELDS.length) return null;
  const until = Date.parse(expiresAt);
  const wanted: Record<string, unknown> = { tenantId: owner.tenantId, userId: owner.userId, deviceId: key.deviceId, keyId: key.keyId,
    runId: card.runId, approvalId: `ordered-review:${challenge}`, actionId: `step:${card.stepIndex}:${card.position}`,
    nonce: challenge.replace(/-/g, ""), expiresAtMs: until, decision };
  if (!Object.entries(wanted).every(([k, v]) => f[k] === v) || until <= Date.now()) return null;
  const payload = Object.freeze(Object.fromEntries(FIELDS.map(k => [k, f[k]]))) as Payload;
  const input = JSON.stringify(["braavo.signed-approval", 1, "ES256", ...FIELDS.map(k => payload[k])]);
  return isOrderedInput(input, orderedPrefix(owner.tenantId!, owner.userId!, key.deviceId, key.keyId)) ? { challenge, payload, input } : null;
}

export const canSign = (phone: PhoneSession | null, owner: AuthSessionSnapshot): phone is PhoneSession =>
  phoneMatches(phone, owner) && !!phone.confirmOrdered && !!phone.credential?.();

/**
 * One signature for exactly what `shown` had on the screen, never repeated by itself. The card to sign is read again and must
 * be the same, so a change while the person was reading asks for a new look instead of a signature. Never throws.
 * The action hash itself also covers what the server keeps to itself, so it cannot be made again here.
 */
export async function signReview(shown: ReviewView, decision: ReviewDecision, owner: AuthSessionSnapshot, phone: PhoneSession | null,
  view: AbortSignal): Promise<SignOutcome> {
  let sent = false;
  try {
    const { token } = owner;
    const key = canSign(phone, owner) ? phone.credential!() : null;
    if (!token || !phone || !key || shown.state !== "waiting" || shown.outdated || !shown.myTurn) return "failed";
    // A yes is only for values that are what their fingerprints say. A no allows nothing and stays possible.
    if (decision === "APPROVED" && !showsWhatItNames(shown)) return "failed";
    const live = () => {
      const now = phone.credential!();
      return !view.aborted && phoneMatches(phone, owner) && now?.deviceId === key.deviceId && now.keyId === key.keyId;
    };
    const at = path(shown.runId), once = { token, signal: view, cache: "no-store", redirect: "error", skipAuthRefresh: true } as const;
    const raw = await apiFetch<unknown>(`${at}?deviceId=${encodeURIComponent(key.deviceId)}&keyId=${encodeURIComponent(key.keyId)}`, once);
    const card = parseReviewCard(raw);
    const signing = same(card, shown) ? payloadOf(raw, card, owner, key, decision) : null;
    if (!signing || !live()) return "failed";
    const { challenge, payload, input } = signing;
    const signature = await phone.confirmOrdered!(input, view);
    if (!live() || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) return "failed";
    const envelope = { protocol: "braavo.signed-approval", version: 1, algorithm: "ES256", payload, signature };
    sent = true;
    const answer = await apiFetch<{ success?: unknown; decision?: unknown } | null>(`${at}/decide`, { ...once, method: "POST",
      body: JSON.stringify({ stepIndex: card.stepIndex, position: card.position, challenge, decision, envelope }) });
    return answer?.success === true && answer.decision === decision ? "signed" : "unknown";
  } catch (e) {
    // These are refused before anything is written. A 404 or 409 also answers a request that the HTTP stack sent
    // twice after a lost connection, so it proves nothing; the next read of the review does.
    const budget = budgetKey(e);
    if (sent && budget) return budget as SignOutcome;
    const refused = e instanceof OfflineBlockedError || (e instanceof ApiError && [400, 401, 403, 429].includes(e.status));
    return sent && !refused ? "unknown" : "failed";
  }
}

/** What a fresh read says about a signature whose answer was lost. */
export function settleOutcome(outcome: SignOutcome, decision: ReviewDecision, before: ReviewView, now: ReviewView): SignOutcome | null {
  // The same person can be asked again later: that answer was for the review before. That nothing was signed stays true.
  if (now.runId !== before.runId || now.stepIndex !== before.stepIndex || now.attempt !== before.attempt) return outcome === "failed" ? outcome : null;
  if (outcome !== "unknown") return outcome;
  const mine = now.reviewers[before.position];
  // Not there yet: the request may still be on its way, so "nothing was recorded" is not said.
  return mine?.decision === decision && mine.userId === before.reviewers[before.position]?.userId ? "signed" : outcome;
}
