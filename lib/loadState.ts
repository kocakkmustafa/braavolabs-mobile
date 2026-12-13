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
