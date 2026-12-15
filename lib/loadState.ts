// Pure load-state model: a failed request is never the same thing as "no data".
// Screens keep this state next to their data so an error can't render as 0 or
// "not found".

export type LoadState<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "empty" }
  | { kind: "error"; notFound: boolean };

export const LOADING: LoadState<never> = { kind: "loading" };

/** A successful response: `empty` when the caller says there is nothing to show. */
export function succeeded<T>(data: T, isEmpty: (data: T) => boolean = defaultIsEmpty): LoadState<T> {
  return isEmpty(data) ? { kind: "empty" } : { kind: "ready", data };
}

function defaultIsEmpty(data: unknown): boolean {
  if (data === null || data === undefined) return true;
  if (Array.isArray(data)) return data.length === 0;
  if (typeof data === "number") return data === 0;
  return false;
}

/** HTTP 404 (an ApiError-shaped `status`) means "not found"; everything else is a failed load. */
export function failed(err: unknown): { kind: "error"; notFound: boolean } {
  const status =
    err && typeof err === "object" && "status" in err ? (err as { status: unknown }).status : undefined;
  return { kind: "error", notFound: status === 404 };
}

/** Any part failing makes the whole view an error; otherwise loading wins over ready/empty. */
export function combineStates(states: ReadonlyArray<LoadState<unknown>>): LoadState<null> {
  if (states.some((s) => s.kind === "error")) return { kind: "error", notFound: false };
  if (states.some((s) => s.kind === "loading")) return { kind: "loading" };
  if (states.every((s) => s.kind === "empty")) return { kind: "empty" };
  return { kind: "ready", data: null };
}

/** Badge text: a failed count shows an em dash, never 0. `null` hides the badge. */
export function badgeText(state: LoadState<number>): string | null {
  if (state.kind === "error") return "—";
  if (state.kind === "ready") return String(state.data);
  return null;
}

// ─── More tab ────────────────────────────────────────────────────────────────
export type CountsView = {
  draft: LoadState<number>;
  risk: LoadState<number>;
  /** Banner with retry shows when drafts OR risks failed. */
  showBanner: boolean;
};

/** Turns the two settled counter requests into the states the More tab renders. */
export function countsFromSettled(
  drafts: PromiseSettledResult<number>,
  risks: PromiseSettledResult<number>,
): CountsView {
  const draft = drafts.status === "fulfilled" ? succeeded(drafts.value) : failed(drafts.reason);
  const risk = risks.status === "fulfilled" ? succeeded(risks.value) : failed(risks.reason);
  return { draft, risk, showBanner: draft.kind === "error" || risk.kind === "error" };
}

export type BadgeView = { text: string; labelKey: string | null };

/** What a row badge renders: dash plus accessible label on error, count when positive, else nothing. */
export function badgeView(state: LoadState<number>): BadgeView | null {
  if (state.kind === "error") return { text: "—", labelKey: "loadState.countUnavailable" };
  if (state.kind === "ready" && state.data > 0) return { text: String(state.data), labelKey: null };
  return null;
}

// ─── Workflow detail ─────────────────────────────────────────────────────────
export type DetailFailure = {
  failure: "notFound" | "failed";
  /** Only a 404 clears already-loaded data; other errors keep it. */
  clearPipeline: boolean;
};

export function detailFailure(err: unknown): DetailFailure {
  const { notFound } = failed(err);
  return { failure: notFound ? "notFound" : "failed", clearPipeline: notFound };
}

export type DetailView = "loading" | "content" | "error" | "notFound";

/** Which body the detail screen shows; a stale pipeline survives a refresh error (shown with a notice). */
export function detailView(loaded: boolean, pipelinePresent: boolean, failure: DetailFailure["failure"] | null): DetailView {
  if (!loaded) return "loading";
  if (failure === "failed" && !pipelinePresent) return "error";
  if (!pipelinePresent) return "notFound";
  return "content";
}

/** Short inline notice when a refresh failed but old data is still shown. */
export function showStaleNotice(pipelinePresent: boolean, failure: DetailFailure["failure"] | null): boolean {
  return pipelinePresent && failure === "failed";
}

/** Request sequence guard: only the latest request may write state. */
export function createSequence() {
  let current = 0;
  return {
    next: () => ++current,
    isLatest: (id: number) => id === current,
  };
}
