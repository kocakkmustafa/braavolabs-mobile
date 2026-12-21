import { countApprovals } from "./inboxModel";
import { decisionQueueBadge, type DecisionQueueBadge } from "./decisionQueue";

const NONE: DecisionQueueBadge = { count: 0, text: undefined };

export type BadgeSnapshot = { token: string; badge: DecisionQueueBadge };
export type BadgeFetchers = {
  groups: () => Promise<{ groups: { approvals: { status?: string | null }[] }[]; nextCursor?: string | null }>;
  stuck: () => Promise<{ runs: unknown[]; nextCursor?: string | null }>;
};

/** One page of each list; a next page only turns the number into a lower bound. */
export async function loadBadge(f: BadgeFetchers): Promise<DecisionQueueBadge> {
  const [g, s] = await Promise.all([f.groups(), f.stuck()]);
  return decisionQueueBadge({
    waiting: countApprovals(g.groups as never, (a: { status?: string | null }) => a.status === "EXPIRED"),
    stuck: s.runs.length,
    waitingMore: !!g.nextCursor,
    stuckMore: !!s.nextCursor,
  });
}

/** A stored number counts only for the token it was read with: a new or missing token shows nothing. */
export function visibleBadge(snap: BadgeSnapshot | null, token: string | null | undefined): DecisionQueueBadge {
  return snap && token && snap.token === token ? snap.badge : NONE;
}

/** Starts one read; the returned cancel makes any late answer a no-op. A failed read applies nothing (last number stays). */
export function startBadgeRefresh(token: string, f: BadgeFetchers, apply: (s: BadgeSnapshot) => void): () => void {
  let live = true;
  void loadBadge(f).then(
    (badge) => { if (live) apply({ token, badge }); },
    () => {},
  );
  return () => { live = false; };
}
