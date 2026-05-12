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
const API_BASE =
  process.env.EXPO_PUBLIC_API_URL ?? "https://api.braavolabs.com/api/v1";

const MOCK_MODE = process.env.EXPO_PUBLIC_MOCK === "1";

// Outside of dev / mock mode, refuse to make a request unless the
// API base is HTTPS. Android (API 28+) and iOS App Transport Security
// would already block most cleartext calls, but on jailbroken devices
// and pre-API-28 Android the OS-level guard is gone. Catching it in
// JS means a build accidentally shipped with an `http://` URL fails
// loudly before it can leak the bearer token over the wire.
const __DEV__FLAG = (globalThis as { __DEV__?: boolean }).__DEV__;
if (
  !MOCK_MODE &&
  !__DEV__FLAG &&
  process.env.EXPO_PUBLIC_ENV === "production" &&
  !API_BASE.startsWith("https://")
) {
  throw new Error(
    `EXPO_PUBLIC_API_URL must be https:// in production. Got: ${API_BASE}`,
  );
}

/**
 * Network requests hang forever if the server's unreachable (no
 * default timeout in fetch). 12s is a comfortable upper bound for
 * dashboard/health calls; anything longer feels broken to the user.
 */
const REQUEST_TIMEOUT_MS = 12_000;

export interface FetchOptions extends RequestInit {
  token?: string | null;
  /** Override the global timeout for this call. */
  timeoutMs?: number;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * One-shot refresh hook. Wired by lib/store.ts at app boot so apiFetch
 * doesn't have to depend on the store synchronously (avoids circular
 * imports). Returns the new access token on success or null when the
 * session is unrecoverable — the caller signs the user out in that case.
 */
type RefreshHook = () => Promise<string | null>;
let refreshHook: RefreshHook | null = null;

export function setApiRefreshHook(hook: RefreshHook | null) {
  refreshHook = hook;
}

// In-flight refresh promise so concurrent 401s share a single refresh
// round-trip instead of hammering /auth/refresh from every screen.
let inflightRefresh: Promise<string | null> | null = null;

async function tryRefreshOnce(): Promise<string | null> {
  if (!refreshHook) return null;
  if (!inflightRefresh) {
    inflightRefresh = refreshHook().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  if (MOCK_MODE) return mockFetch<T>(path, options);

  const { token, headers, timeoutMs = REQUEST_TIMEOUT_MS, signal: callerSignal, ...rest } =
    options;

  // Internal helper so the 401-retry path can re-issue the same request
  // with a fresh access token without re-running the timeout setup twice.
  // `accessToken` accepts `null` because the store models a signed-out
  // session as `token: null`; treating it the same as `undefined` (no
  // Authorization header) keeps the caller types simple.
  const doFetch = async (accessToken: string | null | undefined): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onCallerAbort = () => controller.abort();
    if (callerSignal) callerSignal.addEventListener("abort", onCallerAbort);
    try {
      return await fetch(`${API_BASE}${path}`, {
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          ...headers,
        },
        signal: controller.signal,
        ...rest,
      });
    } finally {
      clearTimeout(timer);
      if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
    }
  };

  try {
    let res = await doFetch(token);

    // 401 + caller passed a token + we have a refresh hook → try once
    // to refresh and replay. Skip on /auth/* paths to avoid a refresh
    // loop when the refresh itself comes back 401.
    if (res.status === 401 && token && !path.startsWith("/auth/")) {
      const fresh = await tryRefreshOnce();
      if (fresh) {
        res = await doFetch(fresh);
      }
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, body.error ?? `API error: ${res.status}`);
    }

    if (res.status === 204) return undefined as T;
    return res.json();
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError(0, "Request timed out — check your network and try again");
    }
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, err instanceof Error ? err.message : "Network error");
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
  avatarUrl: null,
  role: "OWNER",
  createdAt: new Date(Date.now() - 30 * 86400000).toISOString(),
  tenant: { id: "tenant-1", name: "YULALabs", slug: "yulalabs", plan: "PRO" },
  trial: { enabled: true, used: 1, limit: 3, remaining: 2, exhausted: false },
};

const MOCK_COMPANIES = [
  {
    id: "co-1",
    slug: "ai-newsletter",
    name: "AI Weekly",
    description: "Curates and ships a Tuesday newsletter on frontier AI tools",
    status: "ACTIVE" as const,
    primitives: ["content", "research", "outreach"],
    agentCount: 4,
    pipelineCount: 3,
    createdAt: new Date(Date.now() - 12 * 86400000).toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "co-2",
    slug: "saas-outbound",
    name: "Cold Outbound Lab",
    description: "Researches Series A SaaS companies and drafts personalised intros",
    status: "ACTIVE" as const,
    primitives: ["research", "outreach", "crm"],
    agentCount: 5,
    pipelineCount: 4,
    createdAt: new Date(Date.now() - 8 * 86400000).toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "co-3",
    slug: "shorts-factory",
    name: "Shorts Factory",
    description: "Faceless TikTok / YT-Shorts pipeline for AI explainers",
    status: "PAUSED" as const,
    primitives: ["content", "video", "publish"],
    agentCount: 3,
    pipelineCount: 2,
    createdAt: new Date(Date.now() - 20 * 86400000).toISOString(),
    updatedAt: new Date(Date.now() - 2 * 86400000).toISOString(),
  },
  {
    id: "co-4",
    slug: "support-triage",
    name: "Support Triage",
    description: "Auto-classifies inbound tickets and drafts first-touch replies",
    status: "DRAFT" as const,
    primitives: ["support", "classification"],
    agentCount: 2,
    pipelineCount: 1,
    createdAt: new Date(Date.now() - 3 * 86400000).toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

const MOCK_PIPELINES = [
  {
    id: "pl-1",
    companyId: "co-1",
    name: "Weekly issue assembly",
    description: "Scrapes top sources, ranks stories, drafts copy, queues images",
    status: "ACTIVE",
    steps: [
      { name: "Fetch sources", description: "Pull from RSS + arXiv + HN" },
      { name: "Rank stories", description: "Score by signal + freshness" },
      { name: "Draft sections", description: "Headlines + 80-word summaries" },
      { name: "Generate hero image", description: "DALL-E 3, 16:9" },
    ],
    createdAt: new Date().toISOString(),
  },
  {
    id: "pl-2",
    companyId: "co-2",
    name: "ICP enrichment + intro",
    description: "Apollo lookup → profile sniff → 3-line cold intro",
    status: "ACTIVE",
    steps: [
      { name: "Resolve domain", description: "Apollo + Clearbit fallback" },
      { name: "Read site + LinkedIn", description: "Headless fetch" },
      { name: "Draft intro", description: "60-80 words, founder voice" },
    ],
    createdAt: new Date().toISOString(),
  },
  {
    id: "pl-3",
    companyId: "co-3",
    name: "Script + voiceover",
    description: "60s explainer scripts with ElevenLabs TTS",
    status: "PAUSED",
    steps: [
      { name: "Pick topic", description: "From trending feed" },
      { name: "Draft script", description: "60s, hook-driven" },
      { name: "Generate voice", description: "ElevenLabs, voice_id=ABCD" },
    ],
    createdAt: new Date().toISOString(),
  },
];

const MOCK_RUNS = Array.from({ length: 18 }).map((_, i) => ({
  id: `run-${1000 + i}`,
  pipelineId: i % 3 === 0 ? "pl-1" : i % 3 === 1 ? "pl-2" : "pl-3",
  companyId: i % 3 === 0 ? "co-1" : i % 3 === 1 ? "co-2" : "co-3",
  status: (
    i === 0 ? "RUNNING" : i % 7 === 0 ? "FAILED" : "COMPLETED"
  ) as "RUNNING" | "FAILED" | "COMPLETED",
  startedAt: new Date(Date.now() - i * 3600000).toISOString(),
  finishedAt: i === 0 ? null : new Date(Date.now() - i * 3600000 + 90000).toISOString(),
  costUsd: 0.04 + Math.random() * 0.18,
  toolCalls: 5 + Math.floor(Math.random() * 20),
}));

const MOCK_APPROVALS = [
  {
    id: "ap-1",
    companyId: "co-2",
    pipelineRunId: "run-1004",
    reason: "Send 25 cold emails to Series A SaaS founders",
    costUsd: 1.25,
    payload: { recipients: 25, channel: "email", template: "intro_v3" },
    status: "PENDING" as const,
    createdAt: new Date(Date.now() - 6 * 60000).toISOString(),
  },
  {
    id: "ap-2",
    companyId: "co-1",
    pipelineRunId: "run-1003",
    reason: "Generate hero image (DALL-E 3, HD)",
    costUsd: 0.08,
    payload: { provider: "openai", model: "dall-e-3", quality: "hd" },
    status: "PENDING" as const,
    createdAt: new Date(Date.now() - 22 * 60000).toISOString(),
  },
  {
    id: "ap-3",
    companyId: "co-3",
    pipelineRunId: "run-1010",
    reason: "ElevenLabs voiceover (90s, voice ABCD)",
    costUsd: 0.42,
    payload: { provider: "elevenlabs", duration_s: 90, voice: "ABCD" },
    status: "PENDING" as const,
    createdAt: new Date(Date.now() - 90 * 60000).toISOString(),
  },
];

const MOCK_DRAFTS = [
  {
    id: "dr-1",
    companyId: "co-1",
    pipelineRunId: "run-1002",
    channel: "email",
    title: "AI Weekly · Issue 47 · Frontier model price war",
    content:
      "Hey — quick heads-up: OpenAI just dropped GPT-4.1 input pricing by 60%. Anthropic followed within hours with Sonnet 4.6 batch discounts. We dug into the second-order effects: who wins, who panics, and the three startups that should be repricing today.",
    status: "DRAFT" as const,
    createdAt: new Date(Date.now() - 2 * 3600000).toISOString(),
  },
  {
    id: "dr-2",
    companyId: "co-1",
    pipelineRunId: "run-1006",
    channel: "linkedin",
    title: null,
    content:
      "If you ship a product with AI inside, you're now competing with the platform layer's own apps. Here's how the smart founders are repositioning →",
    status: "APPROVED" as const,
    createdAt: new Date(Date.now() - 18 * 3600000).toISOString(),
  },
];

const MOCK_RISKS = [
  {
    id: "rs-1",
    companyId: "co-2",
    type: "cost.anomaly",
    severity: "HIGH" as const,
    message: "Run cost 4.2× the rolling 7-day average — investigate before next batch",
    createdAt: new Date(Date.now() - 35 * 60000).toISOString(),
  },
  {
    id: "rs-2",
    companyId: "co-1",
    type: "loop.detected",
    severity: "MEDIUM" as const,
    message: "Same tool called 14 times in one run; loop guard halted execution",
    createdAt: new Date(Date.now() - 4 * 3600000).toISOString(),
  },
  {
    id: "rs-3",
    companyId: "co-3",
    type: "brand.violation",
    severity: "LOW" as const,
    message: "Draft used a banned phrase ('revolutionary'); auto-rewritten",
    createdAt: new Date(Date.now() - 26 * 3600000).toISOString(),
  },
];

const MOCK_LOGS = [
  { id: "lg-1", action: "run.start", actor: "system", payload: {}, createdAt: new Date(Date.now() - 30000).toISOString() },
  { id: "lg-2", action: "approval.decide", actor: "mustafa", payload: {}, createdAt: new Date(Date.now() - 4 * 60000).toISOString() },
  { id: "lg-3", action: "draft.create", actor: "system", payload: {}, createdAt: new Date(Date.now() - 12 * 60000).toISOString() },
  { id: "lg-4", action: "run.complete", actor: "system", payload: {}, createdAt: new Date(Date.now() - 22 * 60000).toISOString() },
  { id: "lg-5", action: "company.build", actor: "system", payload: {}, createdAt: new Date(Date.now() - 40 * 60000).toISOString() },
  { id: "lg-6", action: "integration.save", actor: "mustafa", payload: {}, createdAt: new Date(Date.now() - 90 * 60000).toISOString() },
  { id: "lg-7", action: "run.start", actor: "system", payload: {}, createdAt: new Date(Date.now() - 2 * 3600000).toISOString() },
  { id: "lg-8", action: "draft.publish", actor: "mustafa", payload: {}, createdAt: new Date(Date.now() - 4 * 3600000).toISOString() },
];

async function mockFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  await delay();

  // Auth — accept anything, return a fake token + user.
  if (path === "/auth/login" || path === "/auth/register") {
    return {
      token: "mock-jwt-token",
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
      activeRuns: 1,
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
    return {
      agents: [
        {
          agentId: "ag-1",
          agentName: "Researcher",
          role: "Research",
          companyName: "AI Weekly",
          totalRuns: 42,
          successRate: 0.95,
          totalCostUsd: 3.18,
          avgDurationMs: 4200,
        },
        {
          agentId: "ag-2",
          agentName: "Outbound Writer",
          role: "Copy",
          companyName: "Cold Outbound Lab",
          totalRuns: 88,
          successRate: 0.88,
          totalCostUsd: 11.4,
          avgDurationMs: 7800,
        },
        {
          agentId: "ag-3",
          agentName: "Voice Director",
          role: "Audio",
          companyName: "Shorts Factory",
          totalRuns: 17,
          successRate: 0.82,
          totalCostUsd: 6.7,
          avgDurationMs: 12500,
        },
      ],
      toolDistribution: [
        { toolName: "web.search", count: 142 },
        { toolName: "openai.chat", count: 98 },
        { toolName: "anthropic.chat", count: 76 },
        { toolName: "elevenlabs.tts", count: 24 },
        { toolName: "image.generate", count: 18 },
        { toolName: "apollo.enrich", count: 12 },
      ],
      period: {
        start: new Date(Date.now() - 30 * 86400000).toISOString(),
        end: new Date().toISOString(),
      },
    } as unknown as T;
  }

  if (path === "/companies") return MOCK_COMPANIES as unknown as T;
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
  if (path.includes("/companies/") && path.includes("/activity")) {
    return { logs: MOCK_LOGS, total: MOCK_LOGS.length } as unknown as T;
  }

  if (path.startsWith("/pipelines/") && !path.includes("/run")) {
    const id = path.split("/")[2];
    const p = MOCK_PIPELINES.find((x) => x.id === id);
    if (!p) throw new ApiError(404, "Pipeline not found");
    return p as unknown as T;
  }
  if (path === "/pipelines" || path.startsWith("/pipelines?")) {
    return MOCK_PIPELINES as unknown as T;
  }
  if (path.includes("/pipelines/") && path.includes("/run")) {
    return MOCK_RUNS[0] as unknown as T;
  }

  if (path.startsWith("/approvals?")) {
    const status = new URL(`http://x${path}`).searchParams.get("status") ?? "PENDING";
    return MOCK_APPROVALS.filter((a) => a.status === status) as unknown as T;
  }
  if (path.includes("/approvals/") && path.includes("/decide")) {
    return { ...MOCK_APPROVALS[0], status: "APPROVED" } as unknown as T;
  }

  if (path.startsWith("/drafts")) return MOCK_DRAFTS as unknown as T;

  if (path === "/onboarding/status") {
    return { completed: false, progress: 60, steps: {} } as unknown as T;
  }

  if (path.startsWith("/devices/")) {
    return { success: true, approvals: true, risks: true, runs: false, drafts: false } as unknown as T;
  }

  if (path === "/billing/usage" || path === "/billing/subscription") {
    return { plan: "PRO" } as unknown as T;
  }

  if (path === "/billing/iap/entitlement") {
    return {
      hasActiveMobileSubscription: false,
      planTier: null,
      expiresAt: null,
      provider: null,
      autoRenew: null,
    } as unknown as T;
  }
  if (path === "/billing/iap/verify") {
    return {
      success: true,
      planTier: "CREATOR",
      status: "active",
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
    } as unknown as T;
  }

  if (path === "/auth/refresh") {
    return { token: "mock-refreshed-token", refreshToken: "mock-refresh-token-2" } as unknown as T;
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
export interface Pipeline {
  id: string;
  companyId: string;
  name: string;
  description: string | null;
  status: string;
  steps: any[];
  lastRun?: { id: string; status: string; startedAt: string; finishedAt: string | null };
  createdAt: string;
}
export interface Run {
  id: string;
  pipelineId: string;
  companyId: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  startedAt: string;
  finishedAt: string | null;
  costUsd: number;
  toolCalls: number;
}
export interface Approval {
  id: string;
  companyId: string;
  pipelineRunId: string | null;
  reason: string;
  costUsd: number;
  payload: Record<string, unknown>;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
}
export interface Draft {
  id: string;
  companyId: string;
  pipelineRunId: string | null;
  channel: string;
  title: string | null;
  content: string;
  status: "DRAFT" | "APPROVED" | "PUBLISHED" | "REJECTED";
  createdAt: string;
}
export interface RiskEvent {
  id: string;
  companyId: string;
  type: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  message: string;
  createdAt: string;
}
export interface ActivityLog {
  id: string;
  action: string;
  actor: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}
export interface UserMe {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: string;
  createdAt: string;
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

export const api = {
  // Auth
  login: (email: string, password: string) =>
    apiFetch<{ token: string; refreshToken: string; user: UserMe; tenant: any }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (data: { email: string; password: string; name: string; tenantName: string }) =>
    apiFetch<{ token: string; refreshToken: string; user: UserMe; tenant: any }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  forgotPassword: (email: string) =>
    apiFetch<{ message: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  // User
  me: (token: string) => apiFetch<UserMe>("/users/me", { token }),

  // Dashboard
  health: (token: string) => apiFetch<HealthData>("/dashboard/health", { token }),
  usage: (token: string) => apiFetch<UsageData>("/dashboard/usage", { token }),
  finance: (token: string) => apiFetch<FinanceData>("/dashboard/finance", { token }),
  listRuns: (token: string, limit = 50, offset = 0) =>
    apiFetch<{ runs: Run[]; total: number }>(
      `/dashboard/runs?limit=${limit}&offset=${offset}`,
      { token },
    ),
  activityLog: (token: string, limit = 50, offset = 0) =>
    apiFetch<{ logs: ActivityLog[]; total: number }>(
      `/dashboard/activity?limit=${limit}&offset=${offset}`,
      { token },
    ),
  riskEvents: (token: string, limit = 50) =>
    apiFetch<RiskEvent[]>(`/dashboard/risk-events?limit=${limit}`, { token }),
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
  listCompanies: (token: string) => apiFetch<Company[]>("/companies", { token }),
  getCompany: (token: string, id: string) =>
    apiFetch<Company & { agents: any[]; pipelines: Pipeline[] }>(
      `/companies/${id}`,
      { token },
    ),
  companyActivity: (token: string, companyId: string, limit = 50) =>
    apiFetch<{ logs: ActivityLog[]; total: number }>(
      `/companies/${companyId}/activity?limit=${limit}`,
      { token },
    ),
  /**
   * Toggle company between ACTIVE / PAUSED. Pausing halts new run
   * triggers but keeps in-flight runs alive (they finish naturally).
   */
  setCompanyStatus: (
    token: string,
    id: string,
    status: "ACTIVE" | "PAUSED" | "DRAFT" | "ARCHIVED",
  ) =>
    apiFetch<Company>(`/companies/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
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
      `/pipelines${companyId ? `?companyId=${companyId}` : ""}`,
      { token },
    ),
  getPipeline: (token: string, id: string) =>
    apiFetch<Pipeline>(`/pipelines/${id}`, { token }),
  triggerRun: (token: string, pipelineId: string, input: Record<string, unknown> = {}) =>
    apiFetch<Run>(`/pipelines/${pipelineId}/run`, {
      method: "POST",
      body: JSON.stringify({ input }),
      token,
    }),
  getRun: (token: string, id: string) => apiFetch<Run>(`/runs/${id}`, { token }),

  // Approvals
  listApprovals: (token: string, status: "PENDING" | "APPROVED" | "REJECTED" = "PENDING") =>
    apiFetch<Approval[]>(`/approvals?status=${status}`, { token }),
  decideApproval: (token: string, id: string, decision: "APPROVED" | "REJECTED") =>
    apiFetch<Approval>(`/approvals/${id}/decide`, {
      method: "POST",
      body: JSON.stringify({ decision }),
      token,
    }),

  // Drafts
  listDrafts: (token: string, companyId: string) =>
    apiFetch<Draft[]>(`/drafts?companyId=${companyId}`, { token }),
  approveDraft: (token: string, id: string, send = false) =>
    apiFetch<Draft>(`/drafts/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ send }),
      token,
    }),

  // Onboarding
  onboardingStatus: (token: string) =>
    apiFetch<{ completed: boolean; progress: number; steps: Record<string, boolean> }>(
      "/onboarding/status",
      { token },
    ),

  // Devices — push token sync. The endpoint is mobile-specific; the
  // backend stores the (token, platform, deviceName) tuple per user
  // so a single account can target multiple devices.
  registerPushToken: (
    token: string,
    payload: {
      token: string;
      platform: string;
      deviceName: string | null;
      osVersion: string | null;
    },
  ) =>
    apiFetch<{ success: boolean }>("/devices/push-token", {
      method: "POST",
      body: JSON.stringify(payload),
      token,
    }),
  unregisterPushToken: (token: string, pushToken: string) =>
    apiFetch<{ success: boolean }>("/devices/push-token", {
      method: "DELETE",
      body: JSON.stringify({ token: pushToken }),
      token,
    }),
  getNotificationPrefs: (token: string) =>
    apiFetch<{ approvals: boolean; risks: boolean; runs: boolean; drafts: boolean }>(
      "/devices/notification-prefs",
      { token },
    ),
  updateNotificationPrefs: (
    token: string,
    prefs: { approvals?: boolean; risks?: boolean; runs?: boolean; drafts?: boolean },
  ) =>
    apiFetch<{ success: boolean }>("/devices/notification-prefs", {
      method: "PATCH",
      body: JSON.stringify(prefs),
      token,
    }),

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
  verifyIap: (
    token: string,
    payload: {
      provider: "apple" | "google" | "revenuecat";
      receipt: string;
      productId: string;
      appUserId?: string;
    },
  ) =>
    apiFetch<{ success: boolean; planTier: string; status: string; expiresAt: string }>(
      "/billing/iap/verify",
      { method: "POST", body: JSON.stringify(payload), token },
    ),
  getIapEntitlement: (token: string) =>
    apiFetch<{
      hasActiveMobileSubscription: boolean;
      planTier: string | null;
      expiresAt: string | null;
      provider: string | null;
      autoRenew: boolean | null;
    }>("/billing/iap/entitlement", { token }),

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
  logout: (token: string) =>
    apiFetch<{ message: string }>("/auth/logout", {
      method: "POST",
      body: JSON.stringify({}),
      token,
    }),
  // deleteAccount mirrors the web's DELETE /users/me. Apple App Store
  // Guideline 5.1.1(v) requires this surface in-app or the build is
  // rejected. Body is { confirm: "DELETE" } per the web contract.
  deleteAccount: (token: string) =>
    apiFetch<{ success: boolean }>("/users/me", {
      method: "DELETE",
      body: JSON.stringify({ confirm: "DELETE" }),
      token,
    }),
};

export type Api = typeof api;
