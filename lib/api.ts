import { ACCOUNT_CLOSED, showClosedAccount } from "./closedAccount";
import { SECOND_STEP_REQUIRED, askSecondStep, beginSignIn, isAwaited } from "./secondStep";
import { launchBudget, type LaunchBudget } from "./templateLaunch";
/**
 * Braavolabs REST client. Mirrors packages/ui/lib/api.ts from the web
 * app — same surface area, same endpoint shapes — so the two clients
 * stay in lockstep as the backend evolves.
 *
 * Configure the base URL via EXPO_PUBLIC_API_URL in `.env`. Defaults
 * to the production API, falls back to localhost for dev.
 *
 * Set EXPO_PUBLIC_MOCK=1 (or leave EXPO_PUBLIC_API_URL unset and
 * choose this mode) to short-circuit every call with canned data —
 * useful for browsing the UI without a backend.
 */
import { parsePlaybookPage, type PlaybookPage } from "./playbooks";
import type { ConsentBody } from "./memoryAsk";
import { SHOWS } from "./computerReview";
import { getLocale, t } from "./i18n";
import { getRequestLocale, localizedRequestHeaders } from "./requestLocale";
import { parseApprovalDecision } from "./approvalDecision";
import { parseOpened } from "./approvalOpen";
import type { RunStatus } from "./runStatus";
import {
  parseApprovalGroupsPage, parseApprovalsFlat, parseReceipt, parseRunsPage,
  type Approval, type ApprovalsPage, type InboxApprovalGroupsPage, type InboxBucket, type InboxRunsPage, type JobReceipt,
} from "./inboxModel";
export type { Approval, ApprovalsPage, InboxApprovalGroupsPage, InboxBucket, InboxRunsPage, JobReceipt };
export type { ApprovalArtifact } from "./inboxModel";
import { normalizeRiskEvents } from "./riskEvents";
import { acceptedPushRevision, registerOwnedPushToken, revokeOwnedPushSession, pushSessionId, type PushRegistrationPayload } from "./pushOwnership";
export type { RiskEvent } from "./riskEvents";

export const CANONICAL_PAID_PLANS = ["INDIVIDUAL", "TEAM"] as const;
export type CanonicalPaidPlan = (typeof CANONICAL_PAID_PLANS)[number];

export type IapVerifyOutcome = "granted" | "manual_review" | "inactive";
export type IapProviderStatus = "active" | "in_grace_period" | "inactive";

/** Server-authored IAP decision. Clients finish only an explicit grant. */
export type IapVerifyResponse =
  | {
      outcome: "granted";
      receiptTier: CanonicalPaidPlan;
      effectiveTier: CanonicalPaidPlan | null;
      providerStatus: "active" | "in_grace_period";
      expiresAt: string;
      reviewCaseId?: never;
    }
  | {
      outcome: "manual_review";
      receiptTier: null;
      effectiveTier: CanonicalPaidPlan | null;
      providerStatus: "active" | "in_grace_period";
      expiresAt: string;
      /** Opaque support reference; never a receipt or store transaction id. */
      reviewCaseId: string;
    }
  | {
      outcome: "inactive";
      receiptTier: CanonicalPaidPlan | null;
      effectiveTier: CanonicalPaidPlan | null;
      providerStatus: "inactive";
      expiresAt: string | null;
      reviewCaseId?: never;
    };

export interface IapEntitlementResponse {
  effectiveTier: CanonicalPaidPlan | null;
  expiresAt?: string | null;
  provider?: "stripe" | "apple" | "google" | null;
  autoRenew?: boolean | null;
  status?: "active" | "in_grace_period" | "inactive";
  /** Pays for an old plan only our support can place. */
  hasManualReview?: boolean;
  /** Pays for a plan this answer cannot name; absent on older servers. */
  unrecordedPlan?: boolean;
  /** The store that still tries to collect a failed payment. */
  paymentRetry?: "apple" | "google";
  /** A paused plan that goes on, and charges, when the pause ends. */
  storePlanPaused?: "google";
  /** Every open review is about a plan that is over. */
  manualReviewEnded?: boolean;
}

const CANONICAL_PAID_PLAN_SET: ReadonlySet<string> = new Set(CANONICAL_PAID_PLANS);

/**
 * Fail-closed plan classifier for mobile consumers.
 *
 * Legacy and unknown values remain readable from the API during migration, but
 * the companion must not guess that they carry a current paid entitlement.
 */
export function isCanonicalPaidPlan(plan: unknown): plan is CanonicalPaidPlan {
  return typeof plan === "string" && CANONICAL_PAID_PLAN_SET.has(plan);
}
import { classifyPath, haltsSession, refusesApproval, routeGeneration } from "./offlineRouting";
import { payOnce } from "./paidOnce";
import { stampRuns } from "./runPlace";
import { base64Encode, type ControlCommand, type RelayEventsPoll, type RelaySession, type SessionEvent } from "./companion";
import type { AnySealedFrame } from "./relay-sealed-core";
import { assertApiBaseTrusted } from "./apiHostTrust";
import { parseAskOptions, parseAskSelection, parseSelectedAskAnswer, type AskSelection } from "./askSelection";

// Re-exported so screens can `import { type RelaySession } from "../../lib/api"`
// alongside the rest of the API's typed shapes — lib/companion.ts is the
// source of truth (it's the pure, RN-free module the relay poll/merge logic
// also lives in; see that file's header for why).
export type {
  RelaySessionSurface,
  RelaySessionStatus,
  RelaySession,
  SessionEvent,
  ApprovalRequestEvent,
  AgentTurnEvent,
  OutputEvent,
  AuditEvent,
  StatusEvent,
  RelayEventsPoll,
  ControlCommand,
} from "./companion";

export const API_BASE =
  process.env.EXPO_PUBLIC_API_URL ?? "https://api.braavolabs.com/api/v1";

const MOCK_MODE = process.env.EXPO_PUBLIC_MOCK === "1";

// Refuse to make a request unless the API base is one we trust for this build.
// Android (API 28+) and iOS App Transport Security already block most cleartext
// calls, but on jailbroken devices and pre-API-28 Android the OS-level guard is
// gone — and neither OS checks WHICH host we talk to. Catching it in JS means a
// build shipped with a wrong or hostile EXPO_PUBLIC_API_URL fails loudly before
// it can leak the bearer token or an IAP receipt.
//
// BR-P0-004: this replaces an earlier guard that checked only the https://
// prefix and only when EXPO_PUBLIC_ENV was exactly "production" — so the
// `preview` profile, which distributes real builds to real testers, was never
// checked, and no host check existed at all. See lib/apiHostTrust.ts.
const __DEV__FLAG = (globalThis as { __DEV__?: boolean }).__DEV__;
assertApiBaseTrusted(API_BASE, {
  env: process.env.EXPO_PUBLIC_ENV,
  mock: MOCK_MODE,
  dev: __DEV__FLAG,
});

/**
 * Network requests hang forever if the server's unreachable (no
 * default timeout in fetch). 12s is a comfortable upper bound for
 * dashboard/health calls; anything longer feels broken to the user.
 */
const REQUEST_TIMEOUT_MS = 12_000;

export interface FetchOptions extends RequestInit {
  /** Credential exchanges require the exact success status and no redirects. */
  expectedStatus?: number;
  /**
   * A strict read of numbers that carries no pairing credential: in a development build it may go to the made-up server on
   * the developer's own machine, like every other read there. A build that is given to people is as strict as without it.
   */
  localInDev?: boolean;
  token?: string | null;
  /** Override the global timeout for this call. */
  timeoutMs?: number;
  /**
   * Per-call escape hatch for the offline gate (E8). When true, this request
   * ignores offlineMode and goes to the cloud — used only after the user
   * explicitly confirms "run in the cloud?" on an offline-blocked action, and
   * for Stop and Deny of a computer session (haltsSession). It is one-shot and
   * per call; it does NOT change the persisted offlineMode.
   */
  forceCloud?: boolean;
  /**
   * Keep this request bound to its caller-supplied session. A 401 is surfaced
   * without invoking the global refresh hook or replaying with a newer token.
   * Defaults to false so ordinary authenticated requests retain one refresh.
   */
  skipAuthRefresh?: boolean;
  /** An initiating screen may retire its own request while a shared refresh is pending. */
  canReplayAfterRefresh?: () => boolean;
  /** It costs money: the same press is paid once, also when its answer is lost (lib/paidOnce.ts). A text stands for the content where the body also carries a yes to a cost limit. */
  paid?: true | string;
  /** The answer is a file: its bytes and what it says it is, as `KeptFile`, in place of JSON. */
  asFile?: boolean;
  /** Başarılı yanıtın başlıklarını okur (örn. düz /approvals listesinde `X-Next-Cursor`). */
  onResponseHeaders?: (headers: { get(name: string): string | null }) => void;
  /** A sign-in that needs a code. The handle goes here and nowhere else: the thrown error does not carry it. */
  onSecondStep?: (handle: string) => void;
}

export class ApiError extends Error {
  /** The words are the server's own, not those of a proxy in front of it. */
  serverError?: boolean;
  /** The server has written this answer down under the id of the press (lib/paidOnce.ts). */
  replayed?: boolean;
  /** `details.reason` of the answer, unread: why a kept file will not come, see lib/keptMedia.ts. */
  mediaReason?: unknown;
  /** Why the server refused, unread: see lib/refusal.ts. */
  errorReason?: unknown;
  /** The answer of an earlier model when a Stop ended the question after it, unread: see lib/chat.ts. */
  stoppedAnswer?: unknown;
  /** Stable server code (e.g. digest_schedule_too_frequent) when the answer carried one. */
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

/** A response/replay belongs to an authentication session that has ended. */
export class SessionChangedError extends Error {
  constructor() {
    super("auth-session-changed");
    this.name = "SessionChangedError";
  }
}

export interface AuthSessionSnapshot {
  generation: number;
  token: string | null;
  userId: string | null;
  tenantId: string | null;
}

type AuthSessionAccessor = () => AuthSessionSnapshot;
let authSessionAccessor: AuthSessionAccessor | null = null;
let tokenSession: AuthSessionSnapshot | null = null;
const sessionTokens = new Set<string>();
// Native callbacks can retain an earlier access token while this session
// rotates. Bound the in-memory lineage; never persist any retired bearer.
const MAX_SESSION_TOKENS = 32;

/** Wired by the store; access-token rotation alone preserves the owner. */
export function setAuthSessionAccessor(accessor: AuthSessionAccessor | null) {
  authSessionAccessor = accessor;
  tokenSession = null;
  sessionTokens.clear();
  inflightRefresh = null;
}

function sameSession(a: AuthSessionSnapshot | null, b: AuthSessionSnapshot | null) {
  return a === null ? b === null : b !== null &&
    a.generation === b.generation && a.userId === b.userId && a.tenantId === b.tenantId &&
    (a.token === null) === (b.token === null);
}

function assertSession(session: AuthSessionSnapshot | null) {
  if (session && !sameSession(session, currentSession())) {
    throw new SessionChangedError();
  }
}

/** True while the account that took this snapshot is still the signed-in one (user, company, generation). */
export function isSnapshotSessionCurrent(session: AuthSessionSnapshot): boolean {
  return sameSession(session, authSessionAccessor?.() ?? null);
}

function currentSession(): AuthSessionSnapshot | null {
  const current = authSessionAccessor?.() ?? null;
  if (!sameSession(tokenSession, current)) {
    sessionTokens.clear();
    tokenSession = current;
  }
  if (current?.token) {
    sessionTokens.add(current.token);
    if (sessionTokens.size > MAX_SESSION_TOKENS) sessionTokens.delete(sessionTokens.values().next().value!);
  }
  return current;
}

/**
 * Thrown by apiFetch when offline mode is ON and the request is a
 * request requiring AI/control permission. This dispatch was blocked, but a
 * prior attempt may already have received a 401 before the setting changed.
 * Callers may offer explicit permission for this action; it is not an ApiError.
 */
export class OfflineBlockedError extends Error {
  constructor(public path: string) {
    super("offline-blocked");
    this.name = "OfflineBlockedError";
  }
}

/**
 * One-shot refresh hook. Wired by lib/store.ts at app boot so apiFetch
 * doesn't have to depend on the store synchronously (avoids circular
 * imports). Returns the new access token on success or null when the
 * request should surface its original 401. The store clears only a current
 * session whose refresh token is authoritatively revoked.
 */
type RefreshHook = (session?: AuthSessionSnapshot) => Promise<string | null>;
let refreshHook: RefreshHook | null = null;

export function setApiRefreshHook(hook: RefreshHook | null) {
  refreshHook = hook;
  // Detached promises may settle later; their finalizers must not clear a
  // replacement hook's pending refresh (including between isolated tests).
  inflightRefresh = null;
}

/**
 * Offline-mode accessor. Wired by lib/store.ts at boot (same pattern as
 * setApiRefreshHook) so apiFetch can read the user's `offlineMode` preference
 * without importing the store synchronously — avoids a circular import and
 * keeps lib/offlineRouting.ts a pure, node-testable module. Returns false
 * until wired, so requests before boot (or in tests that don't wire it) route
 * to the cloud exactly as before.
 */
type OfflineModeAccessor = () => boolean;
let offlineModeAccessor: OfflineModeAccessor | null = null;

export function setOfflineModeAccessor(accessor: OfflineModeAccessor | null) {
  offlineModeAccessor = accessor;
}

/** EK1-06: one attempt of a request, as it goes out. */
export type CallerRequest = Readonly<{ method: string; path: string; body: string | null; token: string }>;
type CallerSigner = (request: CallerRequest) => Promise<string | null>;
let callerSigner: CallerSigner | null = null;
let callerRefused: ((proof: string) => void) | null = null;

/** Wired at start only while EXPO_PUBLIC_PHONE_PROOF is on (components/PhoneInstallation.ts). */
export function setCallerSigner(signer: CallerSigner | null, refused: ((proof: string) => void) | null = null) {
  callerSigner = signer;
  callerRefused = refused;
}

// In-flight refresh promise so concurrent 401s share a single refresh
// round-trip instead of hammering /auth/refresh from every screen.
let inflightRefresh: {
  session: AuthSessionSnapshot | null;
  token: string;
  promise: Promise<string | null>;
} | null = null;

async function tryRefreshOnce(session: AuthSessionSnapshot | null, token: string): Promise<string | null> {
  assertSession(session);
  const current = currentSession();
  // Another request may already have completed this session's rotation by
  // the time an older access-token request reports its 401.
  if (session && current?.token && current.token !== token) return current.token;
  if (!refreshHook) return null;
  if (inflightRefresh && sameSession(inflightRefresh.session, session) && inflightRefresh.token === token) {
    return inflightRefresh.promise;
  }
  const hook = refreshHook;
  const entry = { session, token, promise: Promise.resolve().then(() => hook(session ?? undefined)) };
  entry.promise = entry.promise.finally(() => {
    if (inflightRefresh === entry) inflightRefresh = null;
  });
  inflightRefresh = entry;
  return entry.promise;
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  if (options.paid && !MOCK_MODE) {
    const { paid, ...single } = options;
    return payOnce(`${path}\n${paid === true ? options.body ?? "" : paid}`, (id) => apiFetch<T>(`${path}?once=${id}`, single), options.signal);
  }
  // Read the current preference at every dispatch, including a 401 replay.
  // A backend registration alone cannot authorize egress or claim native AI.
  const assertRouting = () => {
    if (options.forceCloud || !(offlineModeAccessor?.() ?? false)) return;
    if (refusesApproval(path, options.method ?? "GET", options.body)) return;
    const route = routeGeneration({
      offlineMode: true,
      cls: classifyPath(path, options.method ?? "GET", options.body != null),
    });
    if (route !== "cloud") throw new OfflineBlockedError(path);
  };
  assertRouting();

  // Capture the caller's original owner BEFORE dispatch. Explicit old-token
  // logout cleanup opts out; it can never invoke refresh or borrow new auth.
  const owner = !options.skipAuthRefresh ? currentSession() : null;
  if (options.token && owner && !sessionTokens.has(options.token)) throw new SessionChangedError();
  const session = owner ? { ...owner, token: options.token ?? owner.token } : null;
  const assertOwner = () => assertSession(session);

  if (options.expectedStatus !== undefined) {
    // Expo's optional XHR fallback ignores redirect:error. Never hand it
    // a pairing credential or allow a cleartext development origin.
    if (MOCK_MODE || process.env.EXPO_PUBLIC_USE_RN_FETCH === "1" ||
        process.env.EXPO_PUBLIC_USE_RN_FETCH === "true" || options.redirect !== "error") {
      throw new Error("Pairing transport unavailable");
    }
    assertApiBaseTrusted(API_BASE, { dev: options.localInDev === true && __DEV__FLAG === true, mock: false });
  }

  if (MOCK_MODE) {
    const result = await mockFetch<T>(path, options);
    assertOwner();
    return result;
  }

  const {
    token,
    headers,
    timeoutMs = REQUEST_TIMEOUT_MS,
    signal: callerSignal,
    skipAuthRefresh,
    canReplayAfterRefresh,
    forceCloud: _forceCloud,
    onResponseHeaders,
    onSecondStep,
    expectedStatus,
    asFile,
    localInDev: _localInDev,
    ...rest
  } = options;
  const requestLocale = getRequestLocale();

  // One deadline covers headers, body decoding, refresh and the single replay.
  // Promise.race also settles callers when a stalled native bridge ignores abort.
  const controller = new AbortController();
  let rejectDeadline!: (error: Error) => void;
  const deadline = new Promise<never>((_, reject) => { rejectDeadline = reject; });
  const abort = () => {
    controller.abort();
    const error = new Error("Request aborted");
    error.name = "AbortError";
    rejectDeadline(error);
  };
  const timer = setTimeout(abort, timeoutMs);
  callerSignal?.addEventListener("abort", abort, { once: true });
  if (callerSignal?.aborted) abort();
  let sentProof: string | null = null;
  const doFetch = async (accessToken: string | null | undefined): Promise<Response> => {
    assertOwner();
    assertRouting();
    const assertOpen = () => {
      if (controller.signal.aborted) { const error = new Error("Request aborted"); error.name = "AbortError"; throw error; }
    };
    assertOpen();
    // Made here and never earlier: a proof belongs to one attempt. Without one the request goes as always.
    let proof: string | null = null;
    if (callerSigner && accessToken && (rest.method ?? "GET") !== "GET" && (rest.body == null || typeof rest.body === "string")) {
      proof = await callerSigner({ method: rest.method!, path, body: rest.body ?? null, token: accessToken }).catch(() => null);
      assertOwner();
      assertRouting();
      assertOpen();
    }
    sentProof = proof;
    return fetch(`${API_BASE}${path}`, {
      headers: localizedRequestHeaders(headers, requestLocale, {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(proof ? { "x-braavo-caller": proof } : {}),
      }),
      ...rest,
      signal: controller.signal,
    });
  };

  try {
    return await Promise.race([deadline, (async () => {
      let res = await doFetch(token);
      assertOwner();
      if (res.status === 401 && token && !skipAuthRefresh && !path.startsWith("/auth/")) {
        const fresh = await tryRefreshOnce(session, token);
        assertOwner();
        if (fresh && (!canReplayAfterRefresh || canReplayAfterRefresh())) {
          res = await doFetch(fresh);
          assertOwner();
        }
      }
      if (expectedStatus !== undefined && (res.status !== expectedStatus || res.redirected)) {
        // Nothing of the answer is passed on, but the budget's code: that request is still open (OTO-02).
        const code = res.status === 409 && !res.redirected ? (await res.json().catch(() => null) as { code?: unknown } | null)?.code : undefined;
        // Or the word that a yes was not tried and its question is still open (telegramChannel.ts).
        const left = res.status === 422 && !res.redirected ? await res.json().catch(() => null) as { status?: unknown; open?: unknown } | null : null;
        assertOwner();
        if (left?.status === "NOT_STARTED" && left.open === true) throw new ApiError(422, "Unexpected credential response", "NOT_STARTED_OPEN");
        throw new ApiError(res.status, "Unexpected credential response", code === "RUN_BUDGET_NO_ROOM" || code === "RUN_BUDGET_UNREADABLE" ? code : undefined);
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        assertOwner();
        if (body.code === ACCOUNT_CLOSED) {
          const pass = body.details?.closedAccountToken;
          if (typeof pass === "string") showClosedAccount(pass);
          else if (session?.token && token) {
            // Closed while this session was open. The refused refresh ends the session.
            showClosedAccount(null);
            void tryRefreshOnce(session, token).catch(() => {});
          }
        }
        if (body.code === SECOND_STEP_REQUIRED) {
          const handle = body.details?.secondStepHandle;
          if (typeof handle === "string" && handle) onSecondStep?.(handle);
        }
        if (sentProof && body.code === "CALLER_IDENTITY_REQUIRED") callerRefused?.(sentProof);
        const error = new ApiError(res.status, body.error ?? `API error: ${res.status}`, typeof body.code === "string" ? body.code : undefined);
        error.serverError = !!body.error;
        if (body.errorReason !== undefined) error.errorReason = body.errorReason;
        if (body.details?.reason !== undefined) error.mediaReason = body.details.reason;
        if (body.stoppedAnswer !== undefined) error.stoppedAnswer = body.stoppedAnswer;
        error.replayed = (res.headers?.get?.("Idempotency-Replayed") ?? null) !== null;
        throw error;
      }
      onResponseHeaders?.(res.headers);
      if (res.status === 204) return undefined as T;
      const result = asFile
        ? { type: res.headers?.get?.("Content-Type") ?? null, bytes: new Uint8Array(await res.arrayBuffer()) }
        : await res.json();
      assertOwner();
      return result as T;
    })()]);
  } catch (err) {
    // A stale failure must never look like a current-account auth or network
    // failure to a screen. JSON decoding can also span an account change.
    assertOwner();
    // Status 0 is our synthetic "no HTTP response" marker (timeout /
    // network failure). The message is a localized fallback; screens
    // resolve the user-facing copy via errorMessage()/messageForApiStatus()
    // off the status, so this string is rarely shown verbatim.
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError(0, t("common.networkError"));
    }
    if (err instanceof ApiError || err instanceof OfflineBlockedError || err instanceof SessionChangedError) throw err;
    throw new ApiError(0, t("common.networkError"));
  }
  finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", abort);
  }
}

/* ─── Mock layer ─────────────────────────────────────────── */

async function delay(ms = 250) {
  return new Promise((r) => setTimeout(r, ms));
}

const MOCK_USER = {
  id: "mock-user-1",
  email: "founder@braavolabs.com",
  name: "Mustafa Kaan",
  aiConsentAt: null,
  avatarUrl: null,
  role: "OWNER",
  createdAt: new Date(Date.now() - 30 * 86400000).toISOString(),
  // Development fixtures exercise the same current subscription state as
  // production consumers. Legacy/ambiguous fixtures belong in migration tests.
  tenant: { id: "tenant-1", name: "YULALabs", slug: "yulalabs", plan: "INDIVIDUAL" },
  trial: { enabled: false, used: 0, limit: 0, remaining: 0, exhausted: true },
};

// Empty by design: new mobile users see a clean slate. Companies are
// authored on the web (braavolabs.com — `/companies/new`); mobile is
// read+approve, so the right experience for a fresh signup is the
// empty-state CTA: "subscribe → open web dashboard". A non-empty
// mock list misled testers into thinking the app shipped with demo
// companies they couldn't actually edit.
const MOCK_COMPANIES: Array<{
  id: string;
  slug: string;
  name: string;
  description: string;
  status: "ACTIVE" | "PAUSED" | "DRAFT";
  primitives: string[];
  agentCount: number;
  pipelineCount: number;
  createdAt: string;
  updatedAt: string;
}> = [];

// Cleared per product call: a fresh signup sees an empty workspace
// and is funnelled into "subscribe → set up your first company on
// the web". Authoring is desktop-only by design (DESIGN-BRIEF §2.8);
// pre-populating mocks made the empty-state CTAs unreachable in
// MOCK_MODE.
const MOCK_PIPELINES: Array<{
  id: string;
  companyId: string;
  name: string;
  description: string;
  status: string;
  steps: Array<{ name: string; description: string }>;
  createdAt: string;
}> = [];

// One scheduled job, so the digest card can be opened in mock mode (braavolabs://workflows/mock-digest,
// where a "digest skipped" push leads). It is in no list: the empty-workspace states stay reachable.
const MOCK_DIGEST_PIPELINE = {
  id: "mock-digest",
  companyId: "mock-company-1",
  company: { status: "ACTIVE" },
  name: "Weekly digest",
  description: "What the company did this week.",
  steps: [
    { name: "Collect", description: "Read this week's runs" },
    { name: "Summarize", description: "Write the digest" },
  ],
  enabled: true,
  trigger: "SCHEDULED",
  schedule: "0 9 * * 1",
  pipelineType: "SEQUENTIAL",
  config: {} as unknown,
  createdAt: new Date(Date.now() - 14 * 86400000).toISOString(),
};

/** PATCH /pipelines/:id/digest with the answers and refusals of the platform's digest-router.ts. */
function mockSetDigest(id: string, body: Record<string, unknown>) {
  const { enabled, maxCostUsd = null, ...extra } = body;
  if (typeof enabled !== "boolean" || Object.keys(extra).length > 0) throw new ApiError(400, "Validation error");
  if (maxCostUsd !== null && (typeof maxCostUsd !== "number" || !(maxCostUsd >= 0 && maxCostUsd <= 1_000_000) ||
      Math.abs(maxCostUsd * 100 - Math.round(maxCostUsd * 100)) >= 1e-6)) {
    throw new ApiError(400, "maxCostUsd must be null or a number between 0 and 1000000 with at most 2 decimals");
  }
  if (!enabled && maxCostUsd !== null) throw new ApiError(400, "maxCostUsd needs enabled: true");
  if (id !== MOCK_DIGEST_PIPELINE.id) throw new ApiError(404, "Pipeline not found");
  MOCK_DIGEST_PIPELINE.config = enabled ? { digest: maxCostUsd === null ? true : { maxCostUsd } } : {};
  return { id, digest: { enabled, maxCostUsd } };
}

const MOCK_RUNS: Array<{
  id: string;
  pipelineId: string;
  companyId: string;
  status: "RUNNING" | "FAILED" | "COMPLETED";
  startedAt: string;
  finishedAt: string | null;
  costUsd: number;
  toolCalls: number;
}> = [];

const MOCK_APPROVALS: Array<{
  id: string;
  runId: string;
  status: "PENDING";
  description: string | null;
  amountUsd: number | null;
  metadata: { toolName?: string };
  createdAt: string;
}> = [];

const MOCK_DRAFTS: Array<{
  id: string;
  companyId: string;
  type: "SOCIAL_POST" | "EMAIL" | "BLOG_POST" | "AD_COPY" | "VIDEO_SCRIPT";
  channel: string | null;
  title: string;
  content: unknown;
  status: "PENDING" | "APPROVED" | "PUBLISHED" | "REJECTED" | "ARCHIVED";
  createdAt: string;
}> = [];

const MOCK_RISKS: Array<{
  id: string;
  companyId: string;
  type: string;
  severity: "HIGH" | "MEDIUM" | "LOW";
  message: string;
  createdAt: string;
}> = [];

const MOCK_LOGS: Array<{
  id: string;
  action: string;
  actor: string;
  payload: Record<string, unknown>;
  createdAt: string;
}> = [];

// Relay companion mock fixtures (Slice 3). Unlike MOCK_COMPANIES (empty by
// design so the fresh-signup empty-state CTA is reachable), an empty session
// list here would make the whole Companion flow — list, poll, event render,
// approve/steer/kill — untestable in MOCK_MODE. So this ships two
// representative local sessions with a short scripted event stream each,
// entirely local to mock mode (nothing here talks to a real desktop/CLI).
const MOCK_RELAY_SESSIONS: RelaySession[] = [
  {
    sessionId: "mock-relay-desktop-1",
    surface: "desktop",
    label: "Braavolabs Desktop — MacBook Pro",
    cwd: "~/dev/mobile-companion",
    status: "active",
    createdAt: new Date(Date.now() - 12 * 60000).toISOString(),
  },
  {
    sessionId: "mock-relay-cli-1",
    surface: "cli",
    label: "braavo CLI",
    cwd: "~/projects/api",
    status: "active",
    createdAt: new Date(Date.now() - 3 * 3600000).toISOString(),
  },
  // Daemon chat (plan 1.4): `braavo daemon run --relay` registers this label.
  {
    sessionId: "mock-relay-chat-1",
    surface: "cli",
    label: "Braavo chat · mac-mini",
    status: "active",
    createdAt: new Date(Date.now() - 30 * 60000).toISOString(),
  },
];

/** Scripted event stream per mock session, seq starting at 1 (poll returns
 *  events with seq > `after`, matching the real endpoint's contract). */
const MOCK_RELAY_EVENTS: Record<string, SessionEvent[]> = {
  "mock-relay-desktop-1": [
    { sessionId: "mock-relay-desktop-1", seq: 1, ts: new Date().toISOString(), type: "status", state: "running" },
    { sessionId: "mock-relay-desktop-1", seq: 2, ts: new Date().toISOString(), type: "agent-turn", summary: "Reading the changed files…" },
    { sessionId: "mock-relay-desktop-1", seq: 3, ts: new Date().toISOString(), type: "output", textB64: base64Encode("$ pnpm test\n✓ 128 passed\n") },
    {
      sessionId: "mock-relay-desktop-1",
      seq: 4,
      ts: new Date().toISOString(),
      type: "approval-request",
      actionId: "mock-action-1",
      kind: "shell-command",
      dialogText: "Run `rm -rf dist/` to clear the build output?",
    },
  ],
  "mock-relay-cli-1": [
    { sessionId: "mock-relay-cli-1", seq: 1, ts: new Date().toISOString(), type: "status", state: "running" },
    { sessionId: "mock-relay-cli-1", seq: 2, ts: new Date().toISOString(), type: "audit", summary: "Session started from ~/projects/api" },
    { sessionId: "mock-relay-cli-1", seq: 3, ts: new Date().toISOString(), type: "status", state: "ended" },
  ],
  // One finished daemon chat turn, streamed the way the daemon sends it.
  "mock-relay-chat-1": [
    { sessionId: "mock-relay-chat-1", seq: 1, ts: new Date().toISOString(), type: "status", state: "idle" },
    { sessionId: "mock-relay-chat-1", seq: 2, ts: new Date().toISOString(), type: "status", state: "running" },
    { sessionId: "mock-relay-chat-1", seq: 3, ts: new Date().toISOString(), type: "output", textB64: base64Encode("Your computer is ") },
    { sessionId: "mock-relay-chat-1", seq: 4, ts: new Date().toISOString(), type: "output", textB64: base64Encode("answering with a local model.") },
    { sessionId: "mock-relay-chat-1", seq: 5, ts: new Date().toISOString(), type: "agent-turn", summary: "Your computer is answering with a local model." },
    { sessionId: "mock-relay-chat-1", seq: 6, ts: new Date().toISOString(), type: "status", state: "idle" },
    // Opt-in (plan 2.7): only delivered to a poll with include=panel-snapshot.
    // Placeholder: the poll swaps in mockPanelSnapshot() in the app's language.
    { sessionId: "mock-relay-chat-1", seq: 7, ts: new Date().toISOString(), type: "panel-snapshot", company: { name: "Acme Studio" }, agents: [], routines: [], month: { inputTokens: 0, outputTokens: 0 } },
    // FK-14: a finding, posted by the daemon as an audit line.
    { sessionId: "mock-relay-chat-1", seq: 8, ts: new Date().toISOString(), type: "audit", summary: "{finding}" },
  ],
};

/** The seven starter agents, named the way
 *  `braavo company init` names them for the company's language. The model is
 *  the user's own key or a local model; one agent still needs setup. */
function mockPanelSnapshot(seq: number, tr: boolean): SessionEvent {
  const n = (en: string, trName: string) => (tr ? trName : en);
  const at = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();
  return {
    sessionId: "mock-relay-chat-1",
    seq,
    ts: new Date().toISOString(),
    type: "panel-snapshot",
    company: { name: "Acme Studio" },
    agents: [
      { id: "ag_ceo", name: n("General Manager", "Genel Müdür"), role: "ceo", managerId: null, model: "ANTHROPIC/claude-opus-5-5", effort: "medium", status: "idle", runsThisMonth: 12 },
      { id: "ag_market", name: n("Market Analyst", "Pazar Analisti"), role: "market-analyst", managerId: "ag_ceo", model: "OLLAMA/qwen3:8b", effort: "low", status: "running", runsThisMonth: 31 },
      { id: "ag_content", name: n("Content and Social Media Lead", "İçerik ve Sosyal Medya Sorumlusu"), role: "content-social", managerId: "ag_ceo", model: "ANTHROPIC/claude-sonnet-5-5", effort: "medium", status: "idle", runsThisMonth: 6 },
      { id: "ag_voice", name: n("Customer Voice Analyst", "Müşteri Sesi Analisti"), role: "customer-voice", managerId: "ag_content", model: "OLLAMA/qwen3:8b", effort: "low", status: "idle", runsThisMonth: 9 },
      { id: "ag_finance", name: n("Finance Tracker", "Finans Takipçisi"), role: "finance-tracker", managerId: "ag_ceo", model: null, effort: null, status: "error", runsThisMonth: 0 },
      { id: "ag_tech", name: n("Technical Lead", "Teknik Lider"), role: "tech-lead", managerId: "ag_ceo", model: "ANTHROPIC/claude-opus-5-5", effort: "high", status: "paused", runsThisMonth: 4 },
      { id: "ag_release", name: n("Release and Dependency Tracker", "Sürüm ve Bağımlılık Takipçisi"), role: "release-tracker", managerId: "ag_tech", model: "ANTHROPIC/claude-haiku-5-5", effort: "low", status: "idle", runsThisMonth: 14 },
    ],
    routines: [
      { id: "rt_0b6f2c1e-6d0a-4c43-9f3e-2a7d51c8e901", name: n("Watch competitors", "Rakipleri izle"), agentId: "ag_market", nextFireAt: at(45), lastOutcome: "changed" },
      { id: "rt_5e9a7d44-1f2b-4b8e-8c6a-93d0f4b2a1c7", name: n("Weekly digest", "Haftalık özet"), agentId: "ag_ceo", nextFireAt: at(60 * 21), lastOutcome: "ran" },
      { id: "rt_8c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f", name: n("Daily finance check", "Günlük finans kontrolü"), agentId: "ag_finance", nextFireAt: at(60 * 20), lastOutcome: "failed" },
      { id: "rt_2f3e4d5c-6b7a-4980-8a1b-2c3d4e5f6a7b", name: n("Release watch", "Sürüm takibi"), agentId: "ag_release", nextFireAt: at(60 * 5), lastOutcome: "no-change" },
    ],
    month: { inputTokens: 182_400, outputTokens: 41_250 },
  } as SessionEvent;
}

/** Fixture events in the app's language (company panel, finding line). */
function localizeMockEvent(e: SessionEvent): SessionEvent {
  const tr = getLocale() === "tr";
  if (e.type === "panel-snapshot") return mockPanelSnapshot(e.seq, tr);
  if (e.type === "audit" && e.summary === "{finding}") {
    return { ...e, summary: tr ? "Pazar Analisti: 1 değişiklik: Pro plan fiyatı 19 → 24\u00a0USD" : "Market Analyst: 1 change: Pro plan price 19 → 24\u00a0USD" };
  }
  return e;
}

/** Opt-in event types the mock relay withholds unless the poll asks for them
 *  (mirrors the relay's deliverableTo/parseIncludedEventTypes). */
const MOCK_RELAY_OPT_IN_TYPES = new Set(["panel-snapshot"]);

// Whether a mock session's poll should ever report `ended: true` once its
// scripted fixture is fully consumed. The desktop session ends on a pending
// approval — kept "live" so a tester can exercise Allow/Deny in mock mode;
// the CLI session's fixture ends with an explicit status:"ended" event, so
// its poll loop is expected to stop.
const MOCK_RELAY_ENDS_ON_FIXTURE_EXHAUSTED: Record<string, boolean> = {
  "mock-relay-desktop-1": false,
  "mock-relay-cli-1": true,
  "mock-relay-chat-1": false,
};
let mockPushSession = 0;
const mockPushToken = (sessionId: string) => `mock.${base64Encode(JSON.stringify({ pushSessionId: sessionId })).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_")}.mock`;

async function mockFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  await delay();

  // Auth — accept anything, return a fake token + user.
  if (path === "/auth/github/mobile") {
    // Mirrors the server contract: RFC 7636 code_verifier is required.
    let verifier: unknown;
    try { verifier = JSON.parse(String(options.body ?? "{}")).codeVerifier; } catch { /* rejected below */ }
    if (typeof verifier !== "string" || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) {
      throw new ApiError(400, "Invalid or missing codeVerifier");
    }
  }
  if (
    path === "/auth/login" ||
    path === "/auth/register" ||
    path === "/auth/apple/mobile" ||
    path === "/auth/google/mobile" ||
    path === "/auth/github/mobile"
  ) {
    const sessionId = `00000000-0000-4000-8000-${String(++mockPushSession).padStart(12, "0")}`;
    return {
      token: mockPushToken(sessionId),
      refreshToken: mockPushToken(sessionId),
      user: MOCK_USER,
      tenant: MOCK_USER.tenant,
    } as unknown as T;
  }
  if (path === "/auth/forgot-password") {
    return { message: "Reset link sent (mock)" } as unknown as T;
  }
  if (path === "/users/me") return MOCK_USER as unknown as T;

  if (path === "/dashboard/health") {
    return {
      status: "ok",
      activeCompanies: MOCK_COMPANIES.filter((c) => c.status === "ACTIVE").length,
      // No mock runs in flight on a fresh signup; the dashboard tile
      // shows "0 Running" and a "Quiet so far — set up your first
      // company on the web" subtitle once present.
      activeRuns: MOCK_RUNS.filter((r) => r.status === "RUNNING").length,
      pendingApprovals: MOCK_APPROVALS.length,
    } as unknown as T;
  }
  if (path === "/dashboard/usage") {
    const completed = MOCK_RUNS.filter((r) => r.status === "COMPLETED").length;
    const failed = MOCK_RUNS.filter((r) => r.status === "FAILED").length;
    return {
      totalRuns: MOCK_RUNS.length,
      completedRuns: completed,
      failedRuns: failed,
      successRate: completed / Math.max(1, MOCK_RUNS.length),
    } as unknown as T;
  }
  if (path === "/dashboard/finance") {
    const total = MOCK_RUNS.reduce((s, r) => s + r.costUsd, 0);
    return {
      totalCostUsd: total,
      runCount: MOCK_RUNS.length,
      avgCostPerRun: total / Math.max(1, MOCK_RUNS.length),
    } as unknown as T;
  }
  if (path.startsWith("/dashboard/runs")) {
    return { runs: MOCK_RUNS, total: MOCK_RUNS.length } as unknown as T;
  }
  if (path.startsWith("/dashboard/activity")) {
    return { logs: MOCK_LOGS, total: MOCK_LOGS.length } as unknown as T;
  }
  if (path.startsWith("/dashboard/risk-events")) {
    return MOCK_RISKS as unknown as T;
  }
  if (path === "/dashboard/agent-performance") {
    // Empty analytics on a fresh signup — Analytics screen will show
    // the empty-state CTA pointing back to the web setup flow.
    return {
      agents: [],
      toolDistribution: [],
      period: {
        start: new Date(Date.now() - 30 * 86400000).toISOString(),
        end: new Date().toISOString(),
      },
    } as unknown as T;
  }

  if (path === "/companies") return MOCK_COMPANIES as unknown as T;
  // The sample server has no model switch: the company screen shows no model choice there.
  if (/^\/companies\/[^/]+\/models\/options$/.test(path)) throw new ApiError(404, "Not found");
  if (path.startsWith("/companies/") && !path.includes("/activity")) {
    const id = path.split("/")[2];
    const co = MOCK_COMPANIES.find((c) => c.id === id);
    if (!co) throw new ApiError(404, "Company not found");

    // PATCH /companies/:id { status } — flip the in-memory copy so the
    // UI reflects the change in mock mode.
    if (options.method === "PATCH" && options.body) {
      const patch = JSON.parse(options.body as string);
      if (patch.status) {
        (co as { status: Company["status"] }).status = patch.status;
      }
      return co as unknown as T;
    }
    if (options.method === "DELETE") {
      (co as { status: Company["status"] }).status = "ARCHIVED";
      return { success: true } as unknown as T;
    }

    return {
      ...co,
      agents: [
        { id: "ag-1", name: "Researcher", role: "Research" },
        { id: "ag-2", name: "Writer", role: "Copy" },
      ],
      pipelines: MOCK_PIPELINES.filter((p) => p.companyId === co.id),
    } as unknown as T;
  }
  if (path.includes("/companies/") && path.includes("/activity-feed")) {
    const items = MOCK_LOGS.map((l) => ({
      id: l.id,
      action: l.action,
      at: l.createdAt,
      ...(l.actor ? { actor: l.actor } : {}),
      summary: l.action,
    }));
    return { items, nextCursor: null } as unknown as T;
  }

  // Pre-run cost estimate (D3) — must be matched BEFORE the generic
  // /pipelines/:id branch below, which would otherwise return a Pipeline.
  if (path.startsWith("/pipelines/") && path.includes("/cost-estimate")) {
    return {
      stepCount: 4,
      provider: "ANTHROPIC",
      model: "claude-sonnet-5-5",
      lowUsd: 0.03,
      highUsd: 0.1,
      perStepUsd: 0.015,
      isEstimate: true,
      isFree: false,
      unknownModel: false,
      configured: true,
    } as unknown as T;
  }
  const digestOf = options.method === "PATCH" ? /^\/pipelines\/([^/?]+)\/digest$/.exec(path) : null;
  if (digestOf) return mockSetDigest(digestOf[1]!, JSON.parse(String(options.body ?? "{}"))) as unknown as T;
  if (path.startsWith("/pipelines/") && !path.includes("/run")) {
    const id = path.split("/")[2];
    // A copy, as from the wire: a screen that holds it must not see a later save without reading again.
    if (id === MOCK_DIGEST_PIPELINE.id) return { ...MOCK_DIGEST_PIPELINE } as unknown as T;
    const p = MOCK_PIPELINES.find((x) => x.id === id);
    if (!p) throw new ApiError(404, "Pipeline not found");
    return p as unknown as T;
  }
  if (path === "/pipelines" || path.startsWith("/pipelines?")) {
    return MOCK_PIPELINES as unknown as T;
  }
  if (path.includes("/pipelines/") && path.includes("/run")) {
    if (MOCK_RUNS.length === 0) throw new ApiError(404, "No mock runs available");
    return MOCK_RUNS[0] as unknown as T;
  }

  // AI failure explanation (D2)
  if (path.startsWith("/runs/") && path.includes("/explain")) {
    return {
      explanation:
        "The run stopped because a step couldn't reach the external service it needed. This is usually a temporary network issue or a missing credential.",
      suggestedFix: "Check the integration's API key in Settings, then rerun the pipeline.",
      provider: "ANTHROPIC",
      model: "claude-sonnet-5-5",
      generatedByAi: true,
    } as unknown as T;
  }

  if (path.startsWith("/approvals?") && path.includes("groupBy=run")) {
    return { groups: [], nextCursor: null } as unknown as T;
  }
  if (path.startsWith("/runs?")) {
    return { runs: [], nextCursor: null } as unknown as T;
  }
  if (path.startsWith("/approvals?")) {
    const status = new URL(`http://x${path}`).searchParams.get("status") ?? "PENDING";
    return MOCK_APPROVALS.filter((a) => a.status === status) as unknown as T;
  }
  if (path.includes("/approvals/") && path.includes("/decide")) {
    const { decision } = JSON.parse(String(options.body));
    return { success: true, decision } as unknown as T;
  }

  if (path.startsWith("/drafts")) return MOCK_DRAFTS as unknown as T;

  if (path === "/onboarding/status") {
    return { completed: false, progress: 60, steps: {} } as unknown as T;
  }

  if (path.startsWith("/devices/")) {
    return { success: true, approvals: true, risks: true, runs: false, drafts: false } as unknown as T;
  }

  // Relay companion (Slice 3) — order matters: match "/events/poll" and
  // "/commands" BEFORE the bare "/relay/sessions" prefix check.
  if (path.startsWith("/relay/sessions/") && path.includes("/events/poll")) {
    const id = path.split("/")[3] ?? "";
    const after = Number(new URL(`http://x${path}`).searchParams.get("after") ?? "0");
    const fixture = MOCK_RELAY_EVENTS[id] ?? [];
    const included = new Set(
      (new URL(`http://x${path}`).searchParams.get("include") ?? "").split(",").map((v) => v.trim()),
    );
    const events = fixture
      .filter((e) => e.seq > after && (!MOCK_RELAY_OPT_IN_TYPES.has(e.type) || included.has(e.type)))
      .map(localizeMockEvent);
    const lastSeq = fixture.length > 0 ? fixture[fixture.length - 1]!.seq : after;
    const fixtureExhausted = fixture.length > 0 && after >= lastSeq;
    const ended = fixtureExhausted && (MOCK_RELAY_ENDS_ON_FIXTURE_EXHAUSTED[id] ?? true);
    return { events, lastSeq, ended } as unknown as T;
  }
  if (path.startsWith("/relay/sessions/") && path.includes("/commands")) {
    return { success: true } as unknown as T;
  }
  if (path === "/relay/sessions") {
    return { sessions: MOCK_RELAY_SESSIONS } as unknown as T;
  }

  if (path === "/billing/usage") {
    return { plan: "INDIVIDUAL" } as unknown as T;
  }
  if (path === "/billing/subscription") {
    return { plan: "INDIVIDUAL", stripeCustomerId: null, subscription: null } as unknown as T;
  }

  if (path === "/billing/iap/entitlement") {
    return {
      effectiveTier: null,
      expiresAt: null,
      provider: null,
      autoRenew: null,
    } as unknown as T;
  }
  if (path === "/billing/iap/verify") {
    return {
      outcome: "granted",
      receiptTier: "INDIVIDUAL",
      effectiveTier: "INDIVIDUAL",
      providerStatus: "active",
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
    } as unknown as T;
  }

  if (path === "/auth/refresh") {
    const sessionId = pushSessionId(JSON.parse(String(options.body ?? "{}")).refreshToken);
    return { token: sessionId ? mockPushToken(sessionId) : "mock-legacy-token", refreshToken: sessionId ? mockPushToken(sessionId) : "mock-legacy-refresh" } as unknown as T;
  }

  if (path === "/devices/push-token" && options.method === "POST") {
    const body = JSON.parse(String(options.body ?? "{}"));
    if (!pushSessionId(options.token) || !Number.isInteger(body.revision)) throw new ApiError(428, "push-authority-unavailable");
    return { success: true, revision: body.revision } as unknown as T;
  }
  if (path === "/devices/push-session" && options.method === "DELETE") return { success: true } as unknown as T;
  if (path === "/devices/push-token/locale" && options.method === "PATCH") {
    const body = JSON.parse(String(options.body ?? "{}"));
    if (!pushSessionId(options.token) || !Number.isInteger(body.revision)) throw new ApiError(428, "push-authority-unavailable");
    return { success: true } as unknown as T;
  }

  if (path === "/auth/logout") {
    return { message: "Logged out successfully." } as unknown as T;
  }

  if (path === "/users/me" && options.method === "DELETE") {
    return { success: true } as unknown as T;
  }

  // Fall-through: return empty object so unknown endpoints don't crash.
  return {} as T;
}

/* ─── Typed shapes ──────────────────────────────────────────── */

export interface HealthData {
  status: string;
  activeCompanies: number;
  activeRuns: number;
  pendingApprovals: number;
}
export interface UsageData {
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  successRate: number;
}
export interface FinanceData {
  totalCostUsd: number;
  runCount: number;
  avgCostPerRun: number;
}
export interface Company {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  status: "ACTIVE" | "PAUSED" | "DRAFT" | "ARCHIVED";
  primitives: string[];
  agentCount?: number;
  pipelineCount?: number;
  createdAt: string;
  updatedAt: string;
}
/**
 * Shape verified against production on 2026-07-25 (App Review tenant) for
 * `GET /companies/:id`, `GET /pipelines` and `GET /pipelines/scheduled`.
 *
 * This interface previously declared `status: string` (required) and an
 * optional `lastRun` object. NEITHER IS ON THE WIRE. Because the type
 * asserted them, tsc green-lit `pipeline.status.toLowerCase()` and the
 * Company surface crashed on its first real render. Treat every field below
 * as the contract and keep the two phantom fields marked, so the next reader
 * does not re-derive a design from them.
 */
export interface Pipeline {
  id: string;
  companyId: string;
  /** Included by GET /pipelines/:id; lists may omit it. Unknown values fail closed. */
  company?: { status?: string | null } | null;
  name: string;
  description: string | null;
  steps: any[];
  createdAt: string;
  /** false disables scheduled/webhook triggers, not an explicit manual Run. */
  enabled?: boolean;
  /** Cron expression, e.g. "0 9 * * 1,3,5". null for MANUAL triggers. */
  schedule?: string | null;
  /** "SCHEDULED" | "MANUAL" (server enum — do not narrow, it can grow). */
  trigger?: string | null;
  pipelineType?: string | null;
  /** Raw JSON config of GET /pipelines/:id. Read only through lib/digestControl (odd stored data stays "unreadable"). */
  config?: unknown;
  /** KOD-02: true when this workflow runs on one of the person's computers. Absent while the server's switch is off. */
  computerTask?: boolean;
  /** What a computer task will run, as text to read, and the hash the start sends back. Only next to `computerTask: true`. */
  computerWork?: { text: string; hash: string } | null;
  /** ISO timestamp of the last run, or null if it has never run. */
  lastRunAt?: string | null;
  /** Optional schedule policy fields. Only compare fresh responses from both lists. */
  scheduleRevision?: string | null;
  pauseReason?: string | null;
  failureThreshold?: number | null;
  /** Only on `GET /pipelines/scheduled` — real next fire time. */
  nextRunAt?: string | null;
  /**
   * @deprecated NOT RETURNED BY ANY ENDPOINT. Kept optional only because
   * pre-existing screens still read it defensively; every such read resolves
   * to the fallback, so anything derived from it is dead. Do not build on it.
   */
  status?: string;
  /** @deprecated NOT RETURNED BY ANY ENDPOINT — use `lastRunAt`. */
  lastRun?: { id: string; status: string; startedAt: string; finishedAt: string | null };
}
export interface Run {
  id: string;
  pipelineId: string;
  companyId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  costUsd: number;
  toolCalls: number;
}
/** Full run detail (GET /runs/:id) — steps, tool calls, and any pending
 *  approvals (including agent ask_user INPUT questions). Used by the mobile
 *  run-detail screen for pocket control. */
export interface RunStepDetail {
  id: string;
  name: string;
  stepIndex: number;
  status: string;
  startedAt?: string | null;
  reasoning?: string;
  error?: string | null;
  /** What the server knows about a refusal in `reasoning`: see lib/refusal.ts. */
  noteReason?: unknown;
  costUsd?: number | string | null;
  toolCalls?: Array<{ id: string; toolName: string; status: string; durationMs?: number; error?: string | null; output?: unknown }>;
}
export const RUN_LOCATION = process.env.EXPO_PUBLIC_RUN_LOCATION === "1";

export interface RunDetail {
  receiptUsage?: unknown;
  costAttribution?: unknown;
  executionHost?: "server" | "unknown" | "computer";
  executionAssignment?: unknown;
  executorState?: unknown;
  executorSettlement?: unknown;
  computerAsleep?: unknown;
  workSessionUsage?: unknown;
  /** MAL-02: the recorded cost approval. Read only through readRunApproval (lib/runCostConsent.ts). */
  costConsent?: unknown;
  /** KOD-02: the computer this run was started for; sent to the run's owner only. */
  targetComputerId?: string;
  companyId?: string;
  /** MAL-04 p: set on a run that FAILED on a reached spending limit. Read only through lib/spendStop.ts. */
  spendStop?: { code: "SPEND_STOPPED"; scope: string; raiseCompanyId: string | null } | null;
  id: string;
  status: string;
  /** What a paused run waits for; absent when the server names nothing. Read with `milestoneWait`. */
  waitingFor?: unknown;
  costUsd?: number | string | null;
  budgetUsd?: number | string | null;
  error?: string | null;
  /** What the server knows about `error`: see lib/refusal.ts. */
  errorReason?: unknown;
  createdAt?: string;
  completedAt?: string | null;
  steps?: RunStepDetail[];
  approvals?: Array<{ id: string; type?: string; status: string; description?: string; descriptionCut?: boolean; metadata?: { question?: unknown; closedBy?: string }; createdAt?: string; openEnded?: boolean; gone?: string }>;
  pipeline?: { id?: string; name?: string; company?: { name?: string } };
}
/** Pre-run cost estimate (GET /pipelines/:id/cost-estimate). Always a range
 *  and always an estimate — never presented as the exact cost. */
export interface PipelineCostEstimate {
  stepCount: number;
  provider: string;
  model: string;
  lowUsd: number;
  highUsd: number;
  perStepUsd: number;
  isEstimate: boolean;
  isFree: boolean;
  unknownModel: boolean;
  configured: boolean;
}
/** AI failure explanation (POST /runs/:id/explain). */
export interface RunExplanation {
  explanation: string;
  suggestedFix: string;
  provider: string;
  model: string;
  generatedByAi: boolean;
}
export interface KeptFile { type: string | null; bytes: Uint8Array }

export interface Draft {
  id: string;
  companyId: string;
  type: "SOCIAL_POST" | "EMAIL" | "BLOG_POST" | "AD_COPY" | "VIDEO_SCRIPT";
  channel: string | null;
  title: string;
  content: unknown;
  status: "PENDING" | "APPROVED" | "PUBLISHED" | "REJECTED" | "ARCHIVED";
  scheduledAt?: string | null;
  metadata?: unknown;
  createdAt: string;
  updatedAt?: string;
}
export interface ActivityLog {
  id: string;
  action: string;
  actor: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}
/**
 * Sanitized company activity item (`GET /companies/:id/activity-feed`).
 * No payload / e-mail / secret: `actor` is only "system" or an id-shaped
 * string; `summary` is a fixed English platform label (unknown actions are
 * rendered by the server as `Event (action)`).
 */
export interface CompanyActivityItem {
  id: string;
  action: string;
  at: string;
  actor?: string;
  summary: string;
}
export interface CompanyActivityFeed {
  items: CompanyActivityItem[];
  nextCursor: string | null;
}
export interface UserMe {
  id: string;
  email: string;
  emailVerifiedAt: string | null;
  aiConsentAt: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: string;
  createdAt: string;
  /** True when the account signed in with Apple (server F04); absent on older servers. */
  appleLinked?: boolean;
  tenant: { id: string; name: string; slug: string; plan: string };
  trial: {
    enabled: boolean;
    used: number;
    limit: number;
    remaining: number;
    exhausted: boolean;
  };
}

/* ─── API surface ──────────────────────────────────────────── */

export interface SignInSession { token: string; refreshToken: string; user: UserMe; tenant: any }

function isSession(session: SignInSession | null | undefined): boolean {
  return typeof session?.token === "string" && !!session.token && typeof session.user?.id === "string";
}

/**
 * Every way in goes through here. A server that asks for a code is answered in one place (lib/secondStep.ts); the
 * caller sees only the session, or the error that ended the sign-in.
 */
async function signIn(path: string, payload: object): Promise<SignInSession> {
  const attempt = beginSignIn();
  let handle: string | null = null;
  let session: SignInSession;
  try {
    session = await apiFetch<SignInSession>(path, {
      method: "POST", body: JSON.stringify(payload), onSecondStep: value => { handle = value; },
    });
  } catch (error) {
    if (handle === null) throw error;
    const asked: string = handle;
    return askSecondStep(attempt, (code, signal) => sendSecondStep(asked, code, signal), () => new SessionChangedError());
  }
  // A user with no session token is not a session: nothing of it is kept.
  if (!isSession(session)) throw new ApiError(502, "Unexpected sign-in answer");
  // An answer that arrives after the person left or another sign-in began does not sign the person in.
  if (!isAwaited(attempt)) throw new SessionChangedError();
  return session;
}

async function sendSecondStep(handle: string, code: string, signal: AbortSignal): Promise<SignInSession> {
  const session = await apiFetch<SignInSession>("/auth/second-step", {
    method: "POST", cache: "no-store", signal, body: JSON.stringify({ handle, code }),
  });
  // Anything that is not a session is a failed answer; the question stays open.
  if (!isSession(session)) {
    throw new ApiError(502, "Unexpected sign-in answer");
  }
  return session;
}

export const api = {
  // Auth
  login: (email: string, password: string) =>
    signIn("/auth/login", { email, password }),
  register: (data: { email: string; password: string; name: string; tenantName: string }) =>
    signIn("/auth/register", data),
  forgotPassword: (email: string) =>
    apiFetch<{ message: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  // Re-issue an email verification link to the signed-in user.
  // Always succeeds (200) even if already verified, so we don't leak
  // account state.
  resendVerifyEmail: (token: string) =>
    apiFetch<{ message: string }>("/auth/verify-email/resend", {
      method: "POST",
      token,
    }),

  // ── OAuth: mobile-specific sign-in endpoints ──
  // Each provider sends a different proof:
  //   - Apple : an Apple-signed JWS identity token (verified server-side
  //             against appleid.apple.com JWKS)
  //   - Google: a Google-signed JWS id_token (verified server-side
  //             against accounts.google.com JWKS with `aud` pinned to
  //             our iOS/Android OAuth client IDs)
  //   - GitHub: a one-time authorization code that the server exchanges
  //             for an access token using GITHUB_MOBILE_CLIENT_SECRET
  //             (kept server-side only)
  // The endpoint mints a Braavolabs JWT just like /auth/login, so the
  // client-side flow after success is identical.
  loginWithApple: (payload: {
    identityToken: string;
    nonce: string;
    fullName?: string | null;
  }) =>
    signIn("/auth/apple/mobile", payload),
  loginWithGoogleCode: (payload: { code: string }) =>
    signIn("/auth/google/mobile/code", payload),
  loginWithGoogle: (payload: { idToken: string; nonce: string }) =>
    signIn("/auth/google/mobile", payload),
  loginWithGithub: (payload: { code: string; redirectUri: string; codeVerifier: string }) =>
    signIn("/auth/github/mobile", payload),

  // User
  me: (token: string) => apiFetch<UserMe>("/users/me", { token, cache: "no-store" }),
  // Apple 5.1.2(i): explicit, revocable third-party AI data-sharing consent.
  setAiConsent: (token: string, granted: boolean) =>
    apiFetch<{ aiConsentAt: string | null }>("/users/me/ai-consent", {
      method: "POST",
      body: JSON.stringify({ granted }),
      token,
    }),
  // Apple 1.2 / Play AI-GC: report objectionable AI output.
  reportContent: (
    token: string,
    data: { target: string; reason: string; details?: string },
  ) =>
    apiFetch<{ acknowledged: boolean }>("/users/me/report-content", {
      method: "POST",
      body: JSON.stringify(data),
      token,
    }),

  // Dashboard
  health: (token: string) => apiFetch<HealthData>("/dashboard/health", { token }),
  usage: (token: string) => apiFetch<UsageData>("/dashboard/usage", { token }),
  finance: (token: string) => apiFetch<FinanceData>("/dashboard/finance", { token }),
  listRuns: (token: string, limit = 50, offset = 0) =>
    apiFetch<{ runs: Run[]; total: number }>(
      `/dashboard/runs?limit=${limit}&offset=${offset}`,
      { token },
    ).then(answer => stampRuns(answer)),
  activityLog: (token: string, limit = 50, offset = 0) =>
    apiFetch<{ logs: ActivityLog[]; total: number }>(
      `/dashboard/activity?limit=${limit}&offset=${offset}`,
      { token },
    ),
  riskEvents: async (token: string, limit = 50) =>
    normalizeRiskEvents(await apiFetch<unknown>(`/dashboard/risk-events?limit=${limit}`, { token })),
  agentPerformance: (token: string) =>
    apiFetch<{
      agents: Array<{
        agentId: string;
        agentName: string;
        role: string;
        companyName: string;
        totalRuns: number;
        successRate: number;
        totalCostUsd: number;
        avgDurationMs: number;
      }>;
      toolDistribution: Array<{ toolName: string; count: number }>;
      period: { start: string; end: string };
    }>("/dashboard/agent-performance", { token }),

  // Companies
  listCompanies: (token: string) => apiFetch<Company[]>("/companies", { token, cache: "no-store" }),
  getCompany: (token: string, id: string) =>
    apiFetch<Company & { agents: any[]; pipelines: Pipeline[] }>(
      `/companies/${id}`,
      { token },
    ),
  /** MAL-08: read-only model and authority overview (platform GET /companies/:id/models). Parse with lib/modelAuthority. */
  companyModelsOverview: (token: string, companyId: string, opts?: { signal?: AbortSignal }) =>
    apiFetch<unknown>(`/companies/${encodeURIComponent(companyId)}/models`, { token, cache: "no-store", signal: opts?.signal }),
  /** MAL-08: summary read for budget.state only (platform GET /companies/:id/summary). */
  companySummaryRaw: (token: string, companyId: string, opts?: { signal?: AbortSignal }) =>
    apiFetch<unknown>(`/companies/${encodeURIComponent(companyId)}/summary`, { token, cache: "no-store", signal: opts?.signal }),
  /**
   * MAL-04: raise the company monthly limit (platform PATCH /companies/:id/budget, billing:budget, audited). Callers verify
   * the ack with lib/limitDecision. `expectedMonthlyBudgetUsd` is the limit the person saw: when it is no longer the
   * stored one the server writes nothing and answers 409 BUDGET_CHANGED.
   */
  setCompanyLimit: (token: string, companyId: string, monthlyBudgetUsd: number, expectedMonthlyBudgetUsd: number, opts?: { canReplayAfterRefresh?: () => boolean }) =>
    apiFetch<unknown>(`/companies/${encodeURIComponent(companyId)}/budget`, {
      method: "PATCH", body: JSON.stringify({ monthlyBudgetUsd, expectedMonthlyBudgetUsd }), token, canReplayAfterRefresh: opts?.canReplayAfterRefresh,
    }),
  /** MAL-08: what may be chosen per agent and why not (platform GET /companies/:id/models/options; 404 while its switch is off). Parse with lib/modelOptions. */
  companyModelOptions: (token: string, companyId: string) =>
    apiFetch<unknown>(`/companies/${encodeURIComponent(companyId)}/models/options`, { token, cache: "no-store" }),
  /** MAL-08: model and effort of one agent. `from` is what the person saw: another stored model or level answers 409 AGENT_CHANGED. The server checks role, provider, team policy and limit again (402, 403, 422). */
  setAgentModel: (token: string, companyId: string, agentId: string, choice: { model: string; effort: "low" | "medium" | "high" | null }, from: { model: string | null; effort: "low" | "medium" | "high" | null }, opts?: { canReplayAfterRefresh?: () => boolean }) =>
    apiFetch<unknown>(`/companies/${encodeURIComponent(companyId)}/agents/${encodeURIComponent(agentId)}`, {
      method: "PATCH", body: JSON.stringify({
        model: choice.model, reasoningEffort: choice.effort,
        expected: { ...(from.model !== null ? { model: from.model } : {}), reasoningEffort: from.effort },
      }), token, canReplayAfterRefresh: opts?.canReplayAfterRefresh,
    }),
  companyActivity: (token: string, companyId: string, limit = 50) =>
    apiFetch<CompanyActivityFeed>(
      `/companies/${companyId}/activity-feed?limit=${limit}`,
      { token },
    ),
  /**
   * Toggle company between ACTIVE / PAUSED. Pausing halts new run
   * triggers but keeps in-flight runs alive (they finish naturally).
   */
  setCompanyStatus: (
    token: string,
    id: string,
    status: "ACTIVE" | "PAUSED",
  ) =>
    apiFetch<{ success: boolean; status: "ACTIVE" | "PAUSED" }>(`/companies/${id}/${status === "PAUSED" ? "pause" : "resume"}`, {
      method: "POST",
      token,
    }),
  archiveCompany: (token: string, id: string) =>
    apiFetch<{ success: boolean }>(`/companies/${id}`, {
      method: "DELETE",
      token,
    }),

  // Pipelines
  listPipelines: (token: string, companyId?: string) =>
    apiFetch<Pipeline[]>(
      `/pipelines${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`,
      { token, cache: "no-store" },
    ),
  getPipeline: (token: string, id: string) =>
    apiFetch<Pipeline>(`/pipelines/${id}`, { token, cache: "no-store" }),
  /** SOH-06: what this person may be asked about the memory of a run. Read through lib/memoryAsk.ts. */
  memoryOptions: (token: string, companyId: string, runId: string) =>
    apiFetch<unknown>(`/memory/options?companyId=${encodeURIComponent(companyId)}&runId=${encodeURIComponent(runId)}`, { token, cache: "no-store" }),
  /** The answer of a person to one question of a run, or how it stands. */
  captureConsent: (token: string, body: ConsentBody) =>
    apiFetch<unknown>("/memory/capture-consent", { method: "POST", body: JSON.stringify(body), token, cache: "no-store" }),
  /** EK1-08: one page of saved jobs, newest first; null when this server does not offer playbooks. */
  listPlaybooks: async (token: string, cursor?: string): Promise<PlaybookPage | null> => {
    try {
      return parsePlaybookPage(await apiFetch<unknown>(
        `/marketplace/templates/playbooks${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { token, cache: "no-store" }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  savePlaybook: (token: string, runId: string) =>
    apiFetch<unknown>("/marketplace/templates/playbooks/from-run", { method: "POST", body: JSON.stringify({ runId }), token }),
  /** SOH-09 b: PATCH /pipelines/:id/digest (owner/admin). Always sends maxCostUsd explicitly (number or null). */
  setPipelineDigest: (token: string, id: string, body: { enabled: boolean; maxCostUsd: number | null }) =>
    apiFetch<unknown>(`/pipelines/${encodeURIComponent(id)}/digest`, { method: "PATCH", body: JSON.stringify(body), token }),
  /** Asks only whether the server has that route: the empty body is refused before anything is read or written. */
  probePipelineDigest: (token: string, id: string) =>
    apiFetch<unknown>(`/pipelines/${encodeURIComponent(id)}/digest`, { method: "PATCH", body: "{}", token }),
  /**
   * Always-on jobs with a REAL next fire time. The server joins each
   * pipeline's cron with the live scheduler state, so `nextRunAt` is a fact
   * (null when no scheduler is registered) rather than something derived from
   * the cron string client-side. Desktop has shown this since UD5; mobile
   * only ever showed the last run, which answers "did it work?" but not the
   * question a monitoring app exists for: "what is about to happen?".
   */
  listScheduledPipelines: (token: string) =>
    apiFetch<Pipeline[]>("/pipelines/scheduled", { token, cache: "no-store" }),
  triggerRun: (
    token: string,
    pipelineId: string,
    input: Record<string, unknown> = {},
    opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean; budget?: LaunchBudget | null;
      /** MAL-02: the exact { quoteId, upperBoundUsd } the person approved (lib/runCostConsent.ts). */
      costConsent?: { quoteId: string; upperBoundUsd: string | null } },
  ) =>
    apiFetch<Run>(`/pipelines/${pipelineId}/run`, {
      method: "POST",
      paid: JSON.stringify([input, launchBudget(opts?.budget)]),
      body: JSON.stringify({ input, budget: launchBudget(opts?.budget), ...(opts?.costConsent ? { costConsent: opts.costConsent } : {}) }),
      token,
      forceCloud: opts?.forceCloud,
      canReplayAfterRefresh: opts?.canReplayAfterRefresh,
    }),
  /** KOD-02: a run for one of the person's own computers. Its own URL: a server without it answers 404 instead of running anywhere. */
  runOnComputer: (
    token: string, pipelineId: string, targetComputerId: string, workHash: string,
    opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean; budget?: LaunchBudget | null;
      costConsent?: { quoteId: string; upperBoundUsd: string | null } },
  ) =>
    apiFetch<Run & { targetComputerId?: unknown }>(`/pipelines/${encodeURIComponent(pipelineId)}/run-on-computer`, {
      method: "POST",
      paid: JSON.stringify([targetComputerId, workHash, launchBudget(opts?.budget)]),
      body: JSON.stringify({ targetComputerId, workHash, budget: launchBudget(opts?.budget), ...(opts?.costConsent ? { costConsent: opts.costConsent } : {}) }),
      token,
      forceCloud: opts?.forceCloud,
      canReplayAfterRefresh: opts?.canReplayAfterRefresh,
    }),
  /** KOD-02: the person's own computers, raw. lib/computerTarget.ts parseComputers reads it. */
  listComputers: (token: string, opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean }) =>
    apiFetch<unknown>("/executor/v1/computers", { token, cache: "no-store", forceCloud: opts?.forceCloud, canReplayAfterRefresh: opts?.canReplayAfterRefresh }),
  nameComputer: (token: string, computerId: string, name: string) =>
    apiFetch<unknown>(`/executor/v1/computers/${encodeURIComponent(computerId)}`, { method: "PATCH", body: JSON.stringify({ name }), token }),
  // MAL-02 pre-run cost quote (read only; no run, no spend). Returned raw: lib/runCostConsent.ts parseQuoteReply
  // validates it, and anything else is refused.
  costQuote: (token: string, pipelineId: string, opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean; budget?: LaunchBudget | null }) =>
    apiFetch<unknown>(`/pipelines/${pipelineId}/cost-quote`, {
      method: "POST",
      body: JSON.stringify({ budget: launchBudget(opts?.budget) }),
      token,
      cache: "no-store",
      forceCloud: opts?.forceCloud,
      canReplayAfterRefresh: opts?.canReplayAfterRefresh,
    }),
  getRun: (token: string, id: string, opts?: { signal?: AbortSignal }) => apiFetch<RunDetail>(`/runs/${id}`, { cache: "no-store", token, signal: opts?.signal }),
  // Existing server control operation: records cancellation, not a guarantee
  // that an already-dispatched provider call has been interrupted or refunded.
  stopRun: async (token: string, runId: string, opts?: { canReplayAfterRefresh?: () => boolean }) => {
    const result = await apiFetch<{ success: boolean; status: string }>(`/runs/${encodeURIComponent(runId)}/stop`, {
      method: "POST",
      body: JSON.stringify({}),
      canReplayAfterRefresh: opts?.canReplayAfterRefresh,
      token,
    });
    if (result?.success !== true || result.status !== "CANCELLED") {
      throw new ApiError(502, "Invalid run stop acknowledgement");
    }
    return { success: true, status: "CANCELLED" } as const;
  },
  // Mid-run steering — inject operator guidance into a live run; the agent
  // loop drains it on its next turn (pocket control).
  steerRun: (token: string, runId: string, content: string, opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean }) =>
    apiFetch<{ success: boolean; id: string }>(`/runs/${runId}/steer`, {
      method: "POST",
      body: JSON.stringify({ content }),
      token,
      canReplayAfterRefresh: opts?.canReplayAfterRefresh,
      forceCloud: opts?.forceCloud,
    }),

  // Pre-run cost ESTIMATE (D3) — range, never exact; labelled as an estimate
  // in the UI. The run's live costUsd is the source of truth.
  // Defense-in-depth: the backend serialises Postgres NUMERIC as JSON strings
  // (same as costUsd), so coerce the money fields to numbers here — mirrors
  // the runs/[id] costUsd/budgetUsd coerce pattern so a string can never
  // reach a `.toFixed()` downstream and white-screen the screen.
  pipelineCostEstimate: async (token: string, id: string) => {
    const est = await apiFetch<PipelineCostEstimate>(
      `/pipelines/${id}/cost-estimate`,
      { token },
    );
    return {
      ...est,
      lowUsd: Number(est.lowUsd),
      highUsd: Number(est.highUsd),
      perStepUsd: Number(est.perStepUsd),
    };
  },

  // AI-generated explanation of a FAILED run + a one-line suggested fix.
  // Uses the tenant's own LLM key; UI labels the result as AI-generated.
  explainRun: (token: string, id: string) =>
    apiFetch<RunExplanation>(`/runs/${id}/explain`, { method: "POST", token, paid: true }),

  // Approvals
  listApprovals: (token: string, status: "PENDING" | "APPROVED" | "REJECTED" = "PENDING", onResponseHeaders?: FetchOptions["onResponseHeaders"]) =>
    apiFetch<Approval[]>(`/approvals?status=${status}`, { token, onResponseHeaders }),
  /** Düz sayfalı liste: gövde DİZİ, sonraki imleç `X-Next-Cursor` BAŞLIĞINDA. */
  approvalRecipient: async (token: string, id: string, handle: string, signal: AbortSignal) => {
    if (!token || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || !/^[a-f0-9]{64}$/.test(handle) || handle === token) {
      throw new Error("Invalid recipient request");
    }
    return apiFetch<unknown>(`/approvals/${id}/recipient`, {
      token, signal, method: "GET", cache: "no-store", redirect: "error", expectedStatus: 200,
      skipAuthRefresh: true, headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
    });
  },
  pairedReview: async (token: string, id: string, handle: string, signal: AbortSignal) => {
    if (!token || !/^p16_[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9]{64}$/.test(handle) || handle === token) {
      throw new Error("Invalid recipient request");
    }
    return apiFetch<unknown>(`/approvals/${id}/paired/review`, {
      token, signal, method: "POST", body: "{}", cache: "no-store", redirect: "error", expectedStatus: 200,
      skipAuthRefresh: true, headers: { ...SHOWS, "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
    });
  },
  approvalFrame: async (token: string, id: string, handle: string, signal: AbortSignal) => {
    if (!token || !/^p16_[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9]{64}$/.test(handle) || handle === token) {
      throw new Error("Invalid recipient request");
    }
    return apiFetch<unknown>(`/approval-frames/v1/${id}/frame`, {
      token, signal, method: "POST", body: "{}", cache: "no-store", redirect: "error", expectedStatus: 200,
      skipAuthRefresh: true, headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
    });
  },
  listApprovalsPage: async (token: string, status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" = "PENDING", cursor?: string | null, limit: 25 | 100 = 25): Promise<ApprovalsPage> => {
    let header: string | null = null;
    const raw = await apiFetch<unknown>(
      `/approvals?status=${status}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      { token, cache: "no-store", onResponseHeaders: (h) => { header = h.get("X-Next-Cursor"); } },
    );
    return parseApprovalsFlat(raw, header);
  },
  /** `?groupBy=run`: gövde `{ groups, nextCursor }` (imleç gövdede, başlıkta değil). */
  inboxApprovalGroups: (token: string, cursor?: string | null) =>
    apiFetch<unknown>(`/approvals?status=PENDING&groupBy=run&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { token }).then(parseApprovalGroupsPage),
  /** `GET /runs?bucket=`: gövde `{ runs, nextCursor }`. */
  inboxRuns: (token: string, bucket: InboxBucket, cursor?: string | null) =>
    apiFetch<unknown>(`/runs?bucket=${bucket}&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { token }).then(parseRunsPage).then(page => stampRuns(page)),
  /** Koşu makbuzu; 404 `receipt_not_found` = henüz yok. */
  runReceipt: (token: string, runId: string) =>
    apiFetch<unknown>(`/runs/${encodeURIComponent(runId)}/receipt`, { token }).then(parseReceipt),
  // `note` is the answer for an agent ask_user (INPUT) approval, delivered
  // back to the agent on resume; for SPEND it's an optional audit note.
  decideApproval: (
    token: string,
    id: string,
    decision: "APPROVED" | "REJECTED",
    note?: string,
    opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean; window?: string },
  ) =>
    apiFetch<unknown>(`/approvals/${id}/decide`, {
      method: "POST",
      body: JSON.stringify({ decision, note, window: opts?.window }),
      token,
      forceCloud: opts?.forceCloud,
      canReplayAfterRefresh: opts?.canReplayAfterRefresh,
    }).then((result) => parseApprovalDecision(result, decision)),

  /** OTO-02: the card as it is now, and a short window for a yes to exactly that. Decides nothing. 404: the server has no such way for it. */
  openApproval: (token: string, id: string, shown?: string, opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean }) =>
    apiFetch<unknown>(`/approvals/${encodeURIComponent(id)}/open`, {
      method: "POST", body: JSON.stringify({ shown }), token, cache: "no-store",
      forceCloud: opts?.forceCloud, canReplayAfterRefresh: opts?.canReplayAfterRefresh,
    }).then((raw) => parseOpened(raw, id)),

  // Drafts
  listDrafts: (token: string, companyId: string) =>
    apiFetch<Draft[]>(`/drafts?companyId=${companyId}`, { token }),
  /** `expectedUpdatedAt`: of the draft that was read. The server refuses another version (409 DRAFT_CHANGED); an older one ignores it. */
  approveDraft: (token: string, id: string, send = false, opts?: { forceCloud?: boolean }, expectedUpdatedAt?: string) =>
    apiFetch<Draft>(`/drafts/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ send, expectedUpdatedAt }),
      token,
      forceCloud: opts?.forceCloud,
    }),

  // Onboarding
  onboardingStatus: (token: string) =>
    apiFetch<{ completed: boolean; progress: number; steps: Record<string, boolean> }>(
      "/onboarding/status",
      { token },
    ),

  // Device ownership uses the signed login session and a durable revision.
  // Every exported registration path shares this reservation/ACK boundary.
  registerPushToken: (
    token: string,
    payload: PushRegistrationPayload,
  ) =>
    registerOwnedPushToken(token, payload, (body) => apiFetch<{ success: boolean; revision: number }>("/devices/push-token", {
      method: "POST",
      body: JSON.stringify(body),
      token,
    })),
  updatePushLocale: (token: string, pushToken: string, locale: string) => {
    const revision = acceptedPushRevision(token, pushToken);
    if (revision === null) return Promise.resolve({ success: false });
    return apiFetch<{ success: boolean }>("/devices/push-token/locale", {
      method: "PATCH", token, timeoutMs: 5000,
      body: JSON.stringify({ token: pushToken, locale, revision }),
    });
  },
  revokePushSession: (token: string, refreshToken?: string) =>
    revokeOwnedPushSession(token, refreshToken, (capturedRefresh) => apiFetch<{ success: boolean }>("/devices/push-session", {
      method: "DELETE", token, skipAuthRefresh: true,
      body: JSON.stringify(capturedRefresh ? { refreshToken: capturedRefresh } : {}),
    })),
  unregisterPushToken: (token: string, pushToken: string) =>
    apiFetch<{ success: boolean }>("/devices/push-token", {
      method: "DELETE",
      body: JSON.stringify({ token: pushToken }),
      token,
      skipAuthRefresh: true,
    }),
  testNotification: (token: string) =>
    apiFetch<{ result: "accepted" | "limited" | "unavailable" | "unconfirmed" }>("/devices/notification-test", {
      method: "POST", token, body: "{}", skipAuthRefresh: true,
    }),
  getNotificationPrefs: (token: string) =>
    // OTO-02: `approvalReminders` and `timeZone` are there only while the server has the daily reminder.
    apiFetch<{ approvals: boolean; risks: boolean; runs: boolean; drafts: boolean; suppressWhenDesktopActive?: boolean; approvalReminders?: boolean; timeZone?: string | null }>(
      "/devices/notification-prefs",
      { token },
    ),
  updateNotificationPrefs: (
    token: string,
    prefs: { approvals?: boolean; risks?: boolean; runs?: boolean; drafts?: boolean; suppressWhenDesktopActive?: boolean; approvalReminders?: boolean; timeZone?: string | null },
  ) =>
    apiFetch<{ success: boolean }>("/devices/notification-prefs", {
      method: "PATCH",
      body: JSON.stringify(prefs),
      token,
    }),

  // Relay companion (Slice 3) — watch/steer/approve a LOCAL desktop or CLI
  // session from the phone over the cloud relay control-plane. Distinct from
  // the server-orchestrated `runs` above: these sessions execute on the
  // user's OWN machine — the relay is a thin, owner-bound control-plane, so
  // "run in the cloud" never applies to the reads (list/poll), only to the
  // commands. lib/offlineRouting.ts classifies those the same as
  // steerRun/decideApproval (server-run — blockable while offline mode is
  // on), but only steer and approve wait for the person's permission: reject
  // and kill end or refuse work and are sent at once (haltsSession).
  /**
   * Single-shot chat (mobile Ask). Cloud cascade resolves the tenant's OWN
   * BYOK rows server-side — no provider key ever reaches the phone. 400 when
   * no provider is configured (surfaced as actionable text, see lib/chat.ts).
   */
  cascade: (token: string, prompt: string, conversationId?: string, companyId?: string) =>
    apiFetch<{
      answer: string;
      provider: string;
      model: string;
      totalCostUsd: number;
    }>("/research/cascade", { method: "POST", body: JSON.stringify({ prompt, ...(conversationId ? { conversationId } : {}), ...(companyId ? { companyId } : {}) }), token, paid: true }),

  // EK1-04 c (flag OFF, lib/chatConversation.ts): the server issues the id and
  // owns the total; these three only carry it. Answers are parsed by the caller.
  openChatConversation: (token: string) =>
    apiFetch<unknown>("/research/conversations", { method: "POST", body: JSON.stringify({}), token }),
  closeChatConversation: (token: string, id: string) =>
    apiFetch<unknown>(`/research/conversations/${encodeURIComponent(id)}/close`, { method: "POST", body: JSON.stringify({}), token }),
  chatConversationUsage: (token: string, id: string) =>
    apiFetch<unknown>(`/research/conversations/${encodeURIComponent(id)}/usage`, { token }),

  askModelOptions: async (token: string, opts?: { signal?: AbortSignal; companyId?: string }) =>
    parseAskOptions(await apiFetch<unknown>(
      `/research/cascade/options${opts?.companyId ? `?companyId=${encodeURIComponent(opts.companyId)}` : ""}`,
      { token, signal: opts?.signal }), opts?.companyId),
  selectedCascade: async (token: string, prompt: string, choice: AskSelection, conversationId?: string, companyId?: string) => {
    if (!prompt.trim() || prompt.length > 4000) throw new RangeError("Ask prompt must contain 1 to 4000 characters");
    const selection = parseAskSelection(choice);
    const result = await apiFetch<unknown>("/research/cascade/selected", {
      method: "POST", body: JSON.stringify({ prompt, selection, ...(conversationId ? { conversationId } : {}), ...(companyId ? { companyId } : {}) }), token, paid: true,
    });
    return parseSelectedAskAnswer(result, selection);
  },

  listRelaySessions: (token: string, opts?: { signal?: AbortSignal }) =>
    apiFetch<{ sessions: RelaySession[] }>("/relay/sessions", { token, signal: opts?.signal }),
  // RN has no EventSource (see app/runs/[id].tsx) — poll with `after` set to
  // the last seq already rendered; the server returns only events with
  // seq > after. lib/companion.ts's nextPollAfter/shouldStopPolling/
  // mergeSessionEvents hold the client-side bookkeeping for this loop.
  //
  // `include` opts into extra event types (today only "panel-snapshot", for
  // daemon chat sessions — plan 2.7). The relay's `lastSeq` advances past
  // events a client did not ask for, so the cursor logic is unchanged.
  // Callers run `events` through sanitizeSessionEvents (lib/companion.ts):
  // types this build does not know are dropped there.
  pollRelayEvents: (
    token: string,
    sessionId: string,
    after: number,
    opts?: { signal?: AbortSignal; include?: readonly string[] },
  ) =>
    apiFetch<RelayEventsPoll>(
      `/relay/sessions/${sessionId}/events/poll?after=${after}${
        opts?.include && opts.include.length > 0
          ? `&include=${encodeURIComponent(opts.include.join(","))}`
          : ""
      }`,
      { token, signal: opts?.signal },
    ),
  sendRelayCommand: (
    token: string,
    sessionId: string,
    command: ControlCommand | AnySealedFrame,
    opts?: { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean },
  ) =>
    // `commandId` comes back only from a relay with command receipts on.
    apiFetch<{ success: boolean; commandId?: string; duplicate?: boolean }>(`/relay/sessions/${sessionId}/commands`, {
      method: "POST",
      body: JSON.stringify(command),
      token,
      canReplayAfterRefresh: opts?.canReplayAfterRefresh,
      forceCloud: opts?.forceCloud || haltsSession(command),
    }),

  /** ONY-15: the identity keys of a sealed session. The server is not trusted for them (lib/sealedCompanion.ts). */
  relaySealedPeers: (token: string, sessionId: string, opts?: { signal?: AbortSignal }) =>
    apiFetch<unknown>(`/relay/sessions/${sessionId}/sealed-peers`, { token, signal: opts?.signal, cache: "no-store" }),

  // Billing — read-only on mobile
  billingUsage: (token: string) =>
    apiFetch<{
      plan: string;
      period: { start: string; end: string };
      meters: { metric: string; value: number }[];
      live: { runs: number; toolCalls: number };
    }>("/billing/usage", { token }),
  billingSubscription: (token: string) =>
    apiFetch<{
      plan: string;
      stripeCustomerId: string | null;
      /** There is a subscription, but Stripe did not answer about it. */
      subscriptionUnread?: boolean;
      subscription: {
        id: string;
        status: string;
        currentPeriodEnd: string;
        cancelAtPeriodEnd: boolean;
      } | null;
    }>("/billing/subscription", { token }),

  // ── Mobile In-App Purchase entitlement bridge ──
  // verifyIap: posts the StoreKit / Play Billing receipt to the API,
  // which verifies with Apple/Google and writes a MobileSubscription
  // row. Returns the resolved plan tier so the UI can flip to the
  // "you're on Pro" state without a second round-trip.
  //
  // Provider is always the native store — RevenueCat was removed in
  // favour of direct StoreKit / Play Billing integration. `receipt` is
  // the platform proof produced by lib/iap.ts (receiptForVerify): on
  // iOS the StoreKit 2 `transactionId` (with originalTransactionIdentifierIOS
  // fallback) — the 2.1(b) fix; on Android the Play Billing
  // `purchaseToken`. Never a middleware blob.
  verifyIap: (
    token: string,
    payload: {
      provider: "apple" | "google";
      receipt: string;
      productId: string;
    },
  ) =>
    apiFetch<IapVerifyResponse>(
      "/billing/iap/verify",
      { method: "POST", body: JSON.stringify(payload), token },
    ),
  // Silent revalidation never creates a new association or retries a 401.
  restoreOwnedIap: (token: string, originalTransactionId: string, productId: string, signal: AbortSignal) => {
    // Never use the local-network exception for developer builds.
    assertApiBaseTrusted(API_BASE, {});
    return apiFetch<{ outcome: "restored" | "skipped" }>("/billing/iap/restore-owned", {
      method: "POST",
      body: JSON.stringify({ originalTransactionId, productId }),
      token,
      signal,
      skipAuthRefresh: true,
      redirect: "error",
    });
  },
  getIapEntitlement: (token: string) =>
    apiFetch<IapEntitlementResponse>("/billing/iap/entitlement", { token }),
  // EK4-04 Team seats: 404 while the server's switch is off. Both answer with the seats as the server counts them.
  teamSeats: (token: string) => apiFetch<unknown>("/billing/seats", { token, cache: "no-store" }),
  refreshTeamSeats: (token: string) =>
    apiFetch<unknown>("/billing/seats/refresh", { method: "POST", body: "{}", token }),

  // ── Auth refresh + logout + account deletion ──
  // refresh exchanges a refresh token for a new access+refresh pair.
  // The server now also returns the canonical user + tenant snapshot so
  // a role / tenant change since issuance is reflected on the client.
  // Mobile drives this from setApiRefreshHook so 401s replay
  // transparently across the app.
  refresh: (refreshToken: string) =>
    apiFetch<{
      token: string;
      refreshToken: string;
      user?: { id: string; email: string; name: string | null; role: string };
      tenant?: { id: string; name: string; slug: string; plan: string };
    }>("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    }),
  // logout revokes every refresh token issued to the current user on
  // the backend. Without it, a stolen refresh token remains valid for
  // its full TTL even after the user signs out — defeating the point
  // of the sign-out gesture.
  logout: (token: string, refreshToken?: string) =>
    apiFetch<{ message: string }>("/auth/logout", {
      method: "POST",
      body: JSON.stringify(refreshToken ? { refreshToken } : {}),
      token,
      skipAuthRefresh: true,
    }),
  /** A picture, sound or video an agent made (lib/keptMedia.ts). A video can be large. */
  mediaFile: (token: string, id: string, signal?: AbortSignal) =>
    apiFetch<KeptFile>(`/media/assets/${encodeURIComponent(id)}`, { token, signal, asFile: true, timeoutMs: 90_000, cache: "no-store" }),
  personalExport: (token: string, signal: AbortSignal, cursor?: string) =>
    apiFetch<unknown>(cursor ? "/users/me/export/page" : "/users/me/export?paged=1", {
      token,
      signal,
      method: cursor ? "POST" : "GET",
      body: cursor ? JSON.stringify({ cursor }) : undefined,
      cache: "no-store",
      headers: { "Cache-Control": "no-store" },
      redirect: "error",
    }),
  // The two calls a closed account may make. The pass is no session: no refresh, no owner check.
  closedAccountExport: (pass: string, signal: AbortSignal, cursor?: string) =>
    apiFetch<unknown>(cursor ? "/users/me/export/page" : "/users/me/export?paged=1", {
      token: pass,
      skipAuthRefresh: true,
      signal,
      method: cursor ? "POST" : "GET",
      body: cursor ? JSON.stringify({ cursor }) : undefined,
      cache: "no-store",
      headers: { "Cache-Control": "no-store" },
      redirect: "error",
    }),
  deleteClosedAccount: (pass: string) =>
    apiFetch<{ success: boolean; appleAccessRemovalRequired?: boolean }>("/users/me", {
      method: "DELETE",
      body: JSON.stringify({ confirm: "DELETE" }),
      token: pass,
      skipAuthRefresh: true,
    }),
  // deleteAccount mirrors the web's DELETE /users/me. Apple App Store
  // Guideline 5.1.1(v) requires this surface in-app or the build is
  // rejected. Body is { confirm: "DELETE" } per the web contract.
  // appleAuthorizationCode (iOS, Apple-linked accounts) lets the server revoke
  // the account's Sign in with Apple tokens; it is sent once and never stored.
  deleteAccount: (token: string, appleAuthorizationCode?: string) =>
    apiFetch<{ success: boolean; appleAccessRemovalRequired?: boolean }>("/users/me", {
      method: "DELETE",
      body: JSON.stringify(appleAuthorizationCode ? { confirm: "DELETE", appleAuthorizationCode } : { confirm: "DELETE" }),
      token,
    }),
};

export type Api = typeof api;
