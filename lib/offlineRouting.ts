/**
 * Offline routing decision — the PURE consumer layer for the `offlineMode`
 * toggle (E8). This is the fix for the privacy bug where `offlineMode` was a
 * NO-OP: nothing read it before shipping user data to the cloud, so a user who
 * flipped "offline / on-device" ON still egressed to api.braavolabs.com.
 *
 * WHY PURE (no react-native / expo / store / onDeviceLLM imports): this module
 * is unit-tested in a plain node-env (Vitest) with zero native shims. The two
 * runtime signals it needs — the user's `offlineMode` preference and whether an
 * on-device backend is registered (`isOnDeviceAvailable()`) — are passed in as
 * ARGUMENTS, not imported. lib/api.ts reads them at the choke-point and calls
 * `routeGeneration()` before deciding what to do.
 *
 * The actual routing is wired at the single egress choke-point (apiFetch,
 * lib/api.ts) — see that file for how each Route is handled.
 *
 * SCOPE NOTE: apiFetch is the only egress for AI/user *content*. One other
 * network op exists outside it — Expo push-token registration
 * (Notifications.getExpoPushTokenAsync in lib/notifications.ts, an OS/APNs/FCM
 * call). That is device-infrastructure, not AI-generation content, so it is
 * intentionally NOT behind this gate; offline mode governs AI data egress, not
 * OS push registration.
 */

/**
 * How an API path relates to AI generation / data egress:
 * - "server-run"    — a server-orchestrated agent loop (trigger a run, steer a
 *                     live run, resume via an approval decision, approve/send a
 *                     draft). These CANNOT run on-device (Gemma 3n E2B is
 *                     single-shot text; the orchestration lives on the server),
 *                     so when offline they are BLOCKED, not routed.
 * - "single-shot"   — a one-shot text helper (explain a failed run; later:
 *                     draft/summarise). The honest on-device surface: run
 *                     locally when a backend is available, else cloud-with-warning.
 * - "infra"         — auth, token refresh, /users/me, dashboard/reads, billing,
 *                     push-token register, cost ESTIMATE (a GET), and known
 *                     non-generative writes. These ALWAYS go to the cloud, even
 *                     when offline — login/refresh/reads must keep working.
 * - "unknown-write" — an allowlist-UNKNOWN write (POST/PUT/PATCH with a body).
 *                     RESIDUAL-LEAK TRADE-OFF: the mobile client mirrors the web
 *                     API surface as the backend evolves (see lib/api.ts header),
 *                     so a NEW generative endpoint could appear before this
 *                     allowlist is updated. We do NOT hard-block unknown writes
 *                     (that would break legitimate non-AI writes like creating a
 *                     company), but we route them "cloud-with-warning" so the
 *                     egress is never SILENT while offline, and lib/api.ts emits
 *                     a __DEV__ warning naming the path so a mis-classified
 *                     generative endpoint is caught during development and
 *                     promoted into the explicit allowlist. Stricter mode
 *                     (unknown-write -> blocked) is a future hardening option.
 */
export type GenClass = "server-run" | "single-shot" | "infra" | "unknown-write";

/**
 * What lib/api.ts should do with a request:
 * - "cloud"              — send to the remote API as normal.
 * - "on-device"          — run locally via generateOnDevice() (only reachable
 *                          when a native backend is registered; dormant until
 *                          the E8 native adapter ships).
 * - "cloud-with-warning" — send to the cloud, but this egress is happening while
 *                          offline mode is ON — never silent (dev-warned; the
 *                          Settings screen surfaces the standing "cloud routing"
 *                          indicator to the user).
 * - "blocked"            — do not send; throw OfflineBlockedError so the caller
 *                          can offer an explicit "run in the cloud?" affordance.
 */
export type Route = "cloud" | "on-device" | "cloud-with-warning" | "blocked";

/** Server-orchestrated agent-run endpoints (see api.ts line refs in plan-e8). */
const SERVER_RUN_PATTERNS: RegExp[] = [
  /^\/pipelines\/[^/]+\/run$/, //        triggerRun     (POST)
  /^\/runs\/[^/]+\/steer$/, //           steerRun       (POST)
  /^\/approvals\/[^/]+\/decide$/, //     decideApproval (POST) — ask_user answer + SPEND
  /^\/drafts\/[^/]+\/approve$/, //       approveDraft   (POST)
  // sendRelayCommand (POST) — Companion channel (Slice 3): steer/approve/
  // reject/kill a session running on the user's OWN desktop/CLI over the
  // relay control-plane. Classified the same as the server-run patterns
  // above (blockable while offline mode is on) even though the underlying
  // session isn't cloud-orchestrated — steer in particular feeds user text
  // into a live agent loop, same egress shape as steerRun/decideApproval.
  /^\/relay\/sessions\/[^/]+\/commands$/,
];

/** Single-shot text helpers that COULD run on-device. */
const SINGLE_SHOT_PATTERNS: RegExp[] = [
  /^\/runs\/[^/]+\/explain$/, //         explainRun     (POST)
  // Mobile Ask (UM4): a single prompt in, one answer out — no agent loop, no
  // tools, no spend beyond the one completion. Same class as explainRun, so
  // offline mode may route it on-device instead of blocking the screen.
  /^\/research\/cascade$/, //             cascade        (POST)
];

/**
 * Known INFRASTRUCTURE writes (POST/PUT/PATCH with a body) that carry NO
 * AI-generation content and must always reach the cloud — even while offline
 * mode is ON. Without this allowlist they would fall through to "unknown-write"
 * and be dev-warned as a possible leak, which is wrong: auth/refresh/push-token
 * are app mechanics, not AI egress. offlineMode is a preference toggle (it does
 * NOT disable the network), so login/refresh must keep working with it on.
 */
const INFRA_PATTERNS: RegExp[] = [
  /^\/auth(\/|$)/, //     login, refresh, apple, google, signup, logout
  /^\/devices(\/|$)/, //  registerPushToken
];

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH"]);

/**
 * Classify an API path by segment pattern (NOT raw string equality — paths carry
 * `:id` params, e.g. /runs/abc123/steer). Query strings are ignored.
 */
export function classifyPath(path: string, method: string, hasBody: boolean): GenClass {
  const p = (path.split("?")[0] ?? path).trim();
  const m = (method || "GET").toUpperCase();
  if (SERVER_RUN_PATTERNS.some((re) => re.test(p))) return "server-run";
  if (SINGLE_SHOT_PATTERNS.some((re) => re.test(p))) return "single-shot";
  if (INFRA_PATTERNS.some((re) => re.test(p))) return "infra";
  if (WRITE_METHODS.has(m) && hasBody) return "unknown-write";
  return "infra";
}

/**
 * The HYBRID offline policy (user decision, 2026-07-04). Given the user's
 * offlineMode preference, whether an on-device backend is available, and the
 * request's class, decide what lib/api.ts should do. Invariants proven by the
 * truth-table test: infra is ALWAYS cloud (login never blocked); nothing
 * egresses SILENTLY while offline ON (server-run blocks, everything else that
 * still reaches the cloud is cloud-with-warning); single-shot prefers on-device.
 */
export function routeGeneration(a: {
  offlineMode: boolean;
  onDeviceAvailable: boolean;
  cls: GenClass;
}): Route {
  if (!a.offlineMode) return "cloud";
  switch (a.cls) {
    case "infra":
      return "cloud";
    case "server-run":
      return "blocked";
    case "single-shot":
      return a.onDeviceAvailable ? "on-device" : "cloud-with-warning";
    case "unknown-write":
      return "cloud-with-warning";
  }
}
