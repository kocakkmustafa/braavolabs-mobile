/**
 * Company panel from the relay (plan 2.7, founder decision K1) — pure logic.
 *
 * The local daemon posts an opt-in `panel-snapshot` event to its "Braavo
 * chat" relay session (at start and after company changes, at most every
 * 10 s). The phone shows the LATEST one: org tree from `managerId`, each
 * agent's model / effort / status, routines, and month tokens. Quick actions
 * are the daemon's existing text commands sent as `steer`
 * (braavo CLI docs/DAEMON-CHAT.md §4); their answers come back as normal
 * chat turns.
 *
 * Pure (no react-native / expo) so it is unit-tested in node Vitest;
 * app/companion/company/[id].tsx only renders what this returns.
 */

import {
  sanitizeSessionEvents,
  type PanelAgentStatus,
  type PanelSnapshotAgent,
  type PanelSnapshotEvent,
  type PanelSnapshotRoutine,
} from "./companion";
import { MAX_CHAT_MESSAGE_CHARS } from "./relayChat";

/** Value for the poll's `include` query (comma list of opt-in event types). */
export const PANEL_INCLUDE = ["panel-snapshot"] as const;

/** The highest-seq valid snapshot in a stream, or null. Malformed snapshots
 *  (and every other event type) are ignored. */
export function latestPanelSnapshot(events: readonly unknown[]): PanelSnapshotEvent | null {
  let latest: PanelSnapshotEvent | null = null;
  for (const e of sanitizeSessionEvents(events)) {
    if (e.type === "panel-snapshot" && (latest === null || e.seq > latest.seq)) latest = e;
  }
  return latest;
}

export interface OrgNode {
  agent: PanelSnapshotAgent;
  /** 0 for a top-level agent. */
  depth: number;
}

/**
 * Flatten the org into display order (depth-first, siblings in snapshot
 * order). An agent whose manager is missing from the snapshot, or who sits in
 * a managerId cycle, is shown at the top level instead of disappearing.
 */
export function buildOrgTree(agents: readonly PanelSnapshotAgent[]): OrgNode[] {
  const byId = new Map(agents.map((a) => [a.id, a] as const));
  const children = new Map<string, PanelSnapshotAgent[]>();
  const roots: PanelSnapshotAgent[] = [];

  // A manager chain that loops never reaches a root — such agents are roots.
  const reachesRoot = (a: PanelSnapshotAgent): boolean => {
    const seen = new Set<string>([a.id]);
    let cur = a;
    while (cur.managerId !== null) {
      const manager = byId.get(cur.managerId);
      if (!manager) return true; // dangling manager → treated as root below
      if (seen.has(manager.id)) return false;
      seen.add(manager.id);
      cur = manager;
    }
    return true;
  };

  for (const a of agents) {
    const manager = a.managerId !== null ? byId.get(a.managerId) : undefined;
    if (!manager || manager.id === a.id || !reachesRoot(a)) {
      roots.push(a);
    } else {
      const list = children.get(manager.id) ?? [];
      list.push(a);
      children.set(manager.id, list);
    }
  }

  const out: OrgNode[] = [];
  const placed = new Set<string>();
  const walk = (a: PanelSnapshotAgent, depth: number) => {
    if (placed.has(a.id)) return;
    placed.add(a.id);
    out.push({ agent: a, depth });
    for (const child of children.get(a.id) ?? []) walk(child, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // Anything not placed (duplicate ids, cycle members' descendants) still shows.
  for (const a of agents) if (!placed.has(a.id)) walk(a, 0);
  return out;
}

export type PanelTone = "cyan" | "muted" | "warning" | "red";

export function agentStatusTone(status: PanelAgentStatus): PanelTone {
  switch (status) {
    case "running":
      return "cyan";
    case "waiting":
    case "paused":
      return "warning";
    case "error":
      return "red";
    default:
      return "muted";
  }
}

/** Ilık Grafit status mark: colour token + glyph + the i18n word key, so state is never colour-only. */
export type StatusMarkTone = "working" | "approval" | "error" | "done" | "queued";
export interface StatusMark {
  tone: StatusMarkTone;
  glyph: string;
}

export function agentStatusMark(status: PanelAgentStatus): StatusMark {
  switch (status) {
    case "running":
      return { tone: "working", glyph: "●" };
    case "waiting":
      return { tone: "approval", glyph: "◆" };
    case "error":
      return { tone: "error", glyph: "■" };
    case "paused":
      return { tone: "queued", glyph: "○" };
    default:
      return { tone: "done", glyph: "✓" };
  }
}

export interface RoleGroup {
  /** Trimmed role text; "" when the agent has none. */
  role: string;
  agents: PanelSnapshotAgent[];
}

/**
 * Group agents by role (the only department-like field the snapshot carries),
 * keeping first-seen order of roles and of agents inside a role. Case and
 * surrounding whitespace do not split a group.
 */
export function groupAgentsByRole(agents: readonly PanelSnapshotAgent[]): RoleGroup[] {
  const groups = new Map<string, RoleGroup>();
  for (const agent of agents) {
    const role = agent.role.trim();
    const key = role.toLocaleLowerCase();
    const group = groups.get(key) ?? { role, agents: [] };
    group.agents.push(agent);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Whether the agent can be paused or resumed from the phone right now. */
export function agentToggle(status: PanelAgentStatus): "pause" | "resume" {
  return status === "paused" ? "resume" : "pause";
}

/** Routines joined to their agent's name, soonest next run first (routines
 *  with no next run last, in snapshot order). */
export function routinesForDisplay(
  snapshot: Pick<PanelSnapshotEvent, "routines" | "agents">,
): (PanelSnapshotRoutine & { agentName: string | null })[] {
  const names = new Map(snapshot.agents.map((a) => [a.id, a.name] as const));
  const ts = (r: PanelSnapshotRoutine) => {
    const v = r.nextFireAt ? Date.parse(r.nextFireAt) : NaN;
    return Number.isNaN(v) ? Number.POSITIVE_INFINITY : v;
  };
  return snapshot.routines
    .map((r, i) => ({ r, i }))
    .sort((a, b) => ts(a.r) - ts(b.r) || a.i - b.i)
    .map(({ r }) => ({ ...r, agentName: names.get(r.agentId) ?? null }));
}

/** 1234 → "1.2K", 3_400_000 → "3.4M". Locale-free on purpose (compact meta). */
/** Routine outcomes the daemon records (runner + scheduler); anything else is shown as sent. */
export const ROUTINE_OUTCOMES = ["ran", "changed", "no-change", "failed", "skipped-paused", "skipped-preflight-unsupported", "skipped-sleep", "skipped-running", "invalid-rule"] as const;

/** The i18n key for a routine outcome, or null when it is one this app does not know. */
export function routineOutcomeKey(outcome: string): string | null {
  return (ROUTINE_OUTCOMES as readonly string[]).includes(outcome) ? `relayPanel.outcome.${outcome}` : null;
}

export function formatTokenCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${trimZero((n / 1000).toFixed(1))}K`;
  if (n < 1_000_000_000) return `${trimZero((n / 1_000_000).toFixed(1))}M`;
  return `${trimZero((n / 1_000_000_000).toFixed(1))}B`;
}
function trimZero(s: string): string {
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

// ─── Quick actions → steer text ─────────────────────────────────────────────

export type CompanyAction =
  | { kind: "company" }
  | { kind: "findings" }
  | { kind: "run"; routine: string }
  | { kind: "pause"; agent: string }
  | { kind: "resume"; agent: string };

/** Collapse whitespace so a name can never smuggle a second line/command. */
function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * The whole-message text command for an action, or null when it would be
 * empty or exceed the relay's 4000-char steer cap. The daemon matches agents
 * by id, name (case-insensitive) or role, and routines by name.
 */
export function companyCommandText(action: CompanyAction): string | null {
  let text: string;
  switch (action.kind) {
    case "company":
      text = "/company";
      break;
    case "findings":
      text = "/findings";
      break;
    case "run": {
      const name = oneLine(action.routine);
      if (!name) return null;
      text = `/run ${name}`;
      break;
    }
    case "pause":
    case "resume": {
      const name = oneLine(action.agent);
      if (!name) return null;
      text = `/${action.kind} ${name}`;
      break;
    }
  }
  return text.length <= MAX_CHAT_MESSAGE_CHARS ? text : null;
}

/** What `/run` should address: the routine's id when the snapshot carries
 *  one (the daemon matches an id first, so duplicate names stay unambiguous),
 *  otherwise its name (older daemons). */
export function routineCommandKey(routine: Pick<PanelSnapshotRoutine, "id" | "name">): string {
  const id = routine.id !== undefined ? oneLine(routine.id) : "";
  return id || oneLine(routine.name);
}

/** What to send to address an agent: its name, unless another agent in the
 *  snapshot shares that name (case-insensitively) — then its id, which the
 *  daemon also accepts and which is unambiguous. */
export function agentCommandKey(agent: PanelSnapshotAgent, agents: readonly PanelSnapshotAgent[]): string {
  const name = oneLine(agent.name).toLowerCase();
  const clash = agents.some((a) => a.id !== agent.id && oneLine(a.name).toLowerCase() === name);
  return clash || !name ? agent.id : oneLine(agent.name);
}
