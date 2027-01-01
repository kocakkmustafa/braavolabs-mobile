/**
 * Pure policy for the saved AI request blocking preference.
 * Account/workspace reads and explicitly inventoried non-generative mutations
 * retain network access. Push, telemetry, store billing and updates also have
 * network paths outside apiFetch; this preference is not a network kill switch.
 */
export type GenClass = "server-run" | "single-shot" | "infra" | "unknown-write";

/** There is no local inference: AI requests are either sent or blocked. */
export type Route = "cloud" | "blocked";

/** Server-orchestrated agent-run endpoints (see api.ts). */
const SERVER_RUN_PATTERNS: RegExp[] = [
  // An explicit tenant model must never be substituted with another model.
  /^\/research\/cascade\/selected$/,
  /^\/pipelines\/[^/]+\/run$/, //        triggerRun     (POST)
  /^\/pipelines\/[^/]+\/run-on-computer$/, // runOnComputer (POST)
  /^\/runs\/[^/]+\/steer$/, //           steerRun       (POST)
  /^\/approvals\/[^/]+\/decide$/, //     decideApproval (POST) — ask_user answer + SPEND
  /^\/approvals\/[^/]+\/open$/, //       openApproval   (POST) — the first half of the same yes (OTO-02)
  /^\/pipelines\/ordered-reviews\/[^/]+\/decide$/, // a signature that may start the step (EKP-08)
  /^\/drafts\/[^/]+\/approve$/, //       approveDraft   (POST)
  // sendRelayCommand (POST) — Companion channel (Slice 3): steer or approve
  // in a session running on the user's OWN desktop/CLI over the relay
  // control-plane. Stop and Deny share this path and are let through by their
  // kind (haltsSession below). Classified the same as the server-run patterns
  // above (blockable while offline mode is on) even though the underlying
  // session isn't cloud-orchestrated — steer in particular feeds user text
  // into a live agent loop, same egress shape as steerRun/decideApproval.
  /^\/relay\/sessions\/[^/]+\/commands$/,
];

/** Single-shot text helpers that (AI generation). */
const SINGLE_SHOT_PATTERNS: RegExp[] = [
  /^\/runs\/[^/]+\/explain$/, //         explainRun     (POST)
  // Mobile Ask (UM4): a single prompt in, one answer out — no agent loop, no
  // tools, no spend beyond the one completion. It remains blocked while this
  // release has no working native dispatch.
  /^\/research\/cascade$/, //             cascade        (POST)
];

/**
 * Exact method/path inventory from the current mobile API. "infra" means
 * non-generative, not private-data-free or consequence-free.
 */
const INFRA_MUTATIONS = new Set([
  "POST /auth/login",
  "POST /auth/register",
  "POST /auth/forgot-password",
  "POST /auth/verify-email/resend",
  "POST /auth/apple/mobile",
  "POST /auth/google/mobile",
  "POST /auth/google/mobile/code",
  "POST /auth/github/mobile",
  "POST /auth/second-step", // The code of a sign-in. Only the server can answer it, and only now.
  "POST /auth/refresh",
  "POST /auth/logout",
  "POST /auth/pairing-session", // The password step of a phone session.
  "POST /devices/push-token",
  "DELETE /devices/push-token",
  "DELETE /devices/push-session",
  "PATCH /devices/push-token/locale",
  "PATCH /devices/notification-prefs",
  "POST /devices/notification-test",
  "POST /users/me/ai-consent",
  "POST /users/me/report-content",
  "POST /users/me/export/page", // Read only. Keep the cursor out of the URL.
  "DELETE /users/me",
  "POST /billing/iap/verify",
  // ONY-05: stopping and releasing the team, a company or an agent on the server generates nothing.
  "POST /governance/scope-stop",
  "POST /governance/scope-stop/release",
  // Signed record of a Stop request; the Stop itself is infra too (below).
  "POST /paired-stops/v1/review",
  "POST /paired-stops/v1/record",
  "POST /paired-stops/v1/receipt", // Read only. Keep the ids out of the URL.
  // AJS-10: linking and unlinking a chat and reading what waits generate nothing. /confirm and /decide start work: blocked.
  "POST /telegram/v1/link",
  "DELETE /telegram/v1/link",
  "POST /telegram/v1/pending", // Read only. It carries the phone session in a header.
]);

// Company IDs occupy one literal segment. Reject URL-reinterpretable segments
// (dot navigation, encoded separators/dots, backslashes, whitespace) before a write.
const COMPANY_MUTATION = /^\/companies\/([^\s/?#\\%]+)$/;

/** Body presence is retained in the signature for callers, but never grants permission. */
export function classifyPath(path: string, method: string, _hasBody: boolean): GenClass {
  const p = path.split("?")[0] ?? path;
  const m = (method || "GET").toUpperCase();
  // Fetch/URL/server parsers can reinterpret these raw paths. Reject the
  // ambiguity instead of normalizing it into a broader read/write permission.
  // Current endpoint IDs are literal segments; encoded query values are valid.
  if (
    !p.startsWith("/") || p.startsWith("//") ||
    /[\u0000-\u0020\u007f\\#%]/.test(p) ||
    p.split("/").some((segment) => segment === "." || segment === "..")
  ) return "unknown-write";
  if (SERVER_RUN_PATTERNS.some((re) => re.test(p))) return "server-run";
  if (SINGLE_SHOT_PATTERNS.some((re) => re.test(p))) return "single-shot";
  if (INFRA_MUTATIONS.has(`${m} ${p}`)) return "infra";
  const company = COMPANY_MUTATION.exec(p);
  if ((m === "PATCH" || m === "DELETE") && company && company[1] !== "." && company[1] !== "..") return "infra";
  // Stopping existing work does not generate AI output. Keep this available
  // while new AI requests are blocked; no per-request cloud override is needed.
  if (m === "POST" && /^\/runs\/[^\s/?#\\%]+\/stop$/.test(p)) return "infra";
  // SOH-09 d: switching a digest on or off and setting its cost limit generates nothing. This route and method only.
  if (m === "PATCH" && /^\/executor\/v1\/computers\/[0-9a-f-]{36}$/.test(p)) return "infra"; // KOD-02: a computer's name
  if (m === "PATCH" && /^\/pipelines\/[^\s/?#\\%]+\/digest$/.test(p)) return "infra";
  // MAL-08: the limit of a company and the settings of one agent generate nothing. These routes and methods only.
  if (m === "PATCH" && /^\/companies\/[^\s/?#\\%]+\/(budget|agents\/[^\s/?#\\%]+)$/.test(p)) return "infra";
  // EKP-03: adding or removing one's own provider key generates nothing. This route and these methods only.
  if ((m === "PUT" || m === "DELETE") && /^\/member-provider-keys\/[A-Za-z0-9_-]+\/[A-Z]+$/.test(p)) return "infra";
  // EK1-06: this phone's own proof and the models an app may use. They generate nothing. These routes and methods only.
  if (m === "POST" && (p === "/media/phone-installations" || p === "/media/caller-grants")) return "infra";
  if (m === "DELETE" && /^\/media\/(phone-installations|caller-grants)\/[A-Za-z0-9_-]+$/.test(p)) return "infra";
  // Existing API contract: GET/HEAD are reads. Known AI paths above still win.
  return m === "GET" || m === "HEAD" ? "infra" : "unknown-write";
}

/**
 * Stop and Deny of a computer session only end or refuse work, so the setting never holds them back.
 * By exact kind: a message, an Allow, a sealed frame and any kind not known here stay blocked until the user allows it.
 */
export function haltsSession(command: { readonly type: string }): boolean {
  return command.type === "kill" || command.type === "reject";
}

export function routeGeneration(a: {
  offlineMode: boolean;
  cls: GenClass;
}): Route {
  if (!a.offlineMode || a.cls === "infra") return "cloud";
  return "blocked";
}
