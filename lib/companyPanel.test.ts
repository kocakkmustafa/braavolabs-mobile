import { describe, expect, it } from "vitest";
import type { PanelSnapshotAgent, PanelSnapshotEvent, SessionEvent } from "./companion";
import {
  agentCommandKey,
  agentStatusMark,
  agentStatusTone,
  groupAgentsByRole,
  agentToggle,
  buildOrgTree,
  companyCommandText,
  formatTokenCount,
  latestPanelSnapshot,
  routineCommandKey,
  routineOutcomeKey,
  ROUTINE_OUTCOMES,
  routinesForDisplay,
} from "./companyPanel";

const agent = (id: string, managerId: string | null, extra: Partial<PanelSnapshotAgent> = {}): PanelSnapshotAgent => ({
  id, name: id.toUpperCase(), role: id, managerId, model: "OLLAMA/llama3.2", effort: null, status: "idle", runsThisMonth: 0, ...extra,
});
const snapshot = (seq: number, name: string, agents: PanelSnapshotAgent[] = []): PanelSnapshotEvent => ({
  sessionId: "s", seq, ts: "t", type: "panel-snapshot", company: { name }, agents, routines: [], month: { inputTokens: 0, outputTokens: 0 },
});

describe("latestPanelSnapshot", () => {
  it("picks the highest-seq valid snapshot regardless of order", () => {
    const events: unknown[] = [
      snapshot(9, "newest"),
      { sessionId: "s", seq: 3, ts: "t", type: "status", state: "idle" },
      snapshot(4, "older"),
      { sessionId: "s", seq: 12, ts: "t", type: "panel-snapshot", company: { name: "broken" } }, // malformed
      { sessionId: "s", seq: 13, ts: "t", type: "panel-snapshot-v2" }, // unknown type
    ];
    expect(latestPanelSnapshot(events)?.company.name).toBe("newest");
  });

  it("returns null with no snapshot", () => {
    expect(latestPanelSnapshot([])).toBeNull();
    expect(latestPanelSnapshot([{ sessionId: "s", seq: 1, ts: "t", type: "audit", summary: "x" } as SessionEvent])).toBeNull();
  });
});

describe("buildOrgTree", () => {
  it("nests by managerId depth-first, siblings in snapshot order", () => {
    const tree = buildOrgTree([agent("ceo", null), agent("a", "ceo"), agent("b", "ceo"), agent("a1", "a"), agent("solo", null)]);
    expect(tree.map((n) => `${n.depth}:${n.agent.id}`)).toEqual(["0:ceo", "1:a", "2:a1", "1:b", "0:solo"]);
  });

  it("keeps agents whose manager is missing, self-managed, or in a cycle at the top level", () => {
    const tree = buildOrgTree([agent("x", "ghost"), agent("self", "self"), agent("c1", "c2"), agent("c2", "c1"), agent("k", "c1")]);
    expect(tree.map((n) => n.agent.id).sort()).toEqual(["c1", "c2", "k", "self", "x"]);
    expect(tree.every((n) => n.depth === 0)).toBe(true);
  });

  it("never drops or duplicates an agent", () => {
    const agents = [agent("r", null), agent("m", "r"), agent("l", "m"), agent("o", "zz")];
    const tree = buildOrgTree(agents);
    expect(tree).toHaveLength(agents.length);
    expect(new Set(tree.map((n) => n.agent.id)).size).toBe(agents.length);
  });
});

describe("status, routines and tokens", () => {
  it("maps statuses to tones and the pause/resume toggle", () => {
    expect(agentStatusTone("running")).toBe("cyan");
    expect(agentStatusTone("error")).toBe("red");
    expect(agentStatusTone("paused")).toBe("warning");
    expect(agentStatusTone("waiting")).toBe("warning");
    expect(agentStatusTone("idle")).toBe("muted");
    expect(agentToggle("paused")).toBe("resume");
    expect(agentToggle("running")).toBe("pause");
  });

  it("orders routines by next run (none last) and joins the agent name", () => {
    const rows = routinesForDisplay({
      agents: [agent("a", null)],
      routines: [
        { name: "never", agentId: "a", nextFireAt: null, lastOutcome: null },
        { name: "later", agentId: "a", nextFireAt: "2026-11-02T10:00:00.000Z", lastOutcome: "ok" },
        { name: "soon", agentId: "gone", nextFireAt: "2026-11-01T10:00:00.000Z", lastOutcome: null },
      ],
    });
    expect(rows.map((r) => r.name)).toEqual(["soon", "later", "never"]);
    expect(rows[0]!.agentName).toBeNull();
    expect(rows[1]!.agentName).toBe("A");
  });

  it("formats token counts compactly", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(999)).toBe("999");
    expect(formatTokenCount(1000)).toBe("1K");
    expect(formatTokenCount(182_400)).toBe("182.4K");
    expect(formatTokenCount(3_400_000)).toBe("3.4M");
    expect(formatTokenCount(-5)).toBe("0");
    expect(formatTokenCount(Number.NaN)).toBe("0");
  });
});

describe("quick action commands", () => {
  it("builds the daemon's whole-message text commands", () => {
    expect(companyCommandText({ kind: "company" })).toBe("/company");
    expect(companyCommandText({ kind: "findings" })).toBe("/findings");
    expect(companyCommandText({ kind: "run", routine: "Competitor watch" })).toBe("/run Competitor watch");
    expect(companyCommandText({ kind: "pause", agent: "Market Analyst" })).toBe("/pause Market Analyst");
    expect(companyCommandText({ kind: "resume", agent: "Social" })).toBe("/resume Social");
  });

  it("collapses whitespace so a name cannot inject a second line, and refuses empty / oversize", () => {
    expect(companyCommandText({ kind: "run", routine: "  a\n/new\tb " })).toBe("/run a /new b");
    expect(companyCommandText({ kind: "pause", agent: "   " })).toBeNull();
    expect(companyCommandText({ kind: "run", routine: "x".repeat(4000) })).toBeNull();
  });

  it("runs a routine by id when the snapshot has one, by name otherwise", () => {
    const withId = { id: "rt_0b6f2c1e-6d0a-4c43-9f3e-2a7d51c8e901", name: "Competitor watch" };
    expect(routineCommandKey(withId)).toBe("rt_0b6f2c1e-6d0a-4c43-9f3e-2a7d51c8e901");
    expect(companyCommandText({ kind: "run", routine: routineCommandKey(withId) })).toBe("/run rt_0b6f2c1e-6d0a-4c43-9f3e-2a7d51c8e901");
    expect(routineCommandKey({ name: " Weekly  digest " })).toBe("Weekly digest");
    expect(routineCommandKey({ id: "  ", name: "Fallback" })).toBe("Fallback");
  });

  it("accepts snapshots with and without routine ids, rejects a non-string id", () => {
    const base = { sessionId: "s", ts: "t", type: "panel-snapshot", company: { name: "A" }, agents: [], month: { inputTokens: 0, outputTokens: 0 } };
    const r = { name: "R", agentId: "a", nextFireAt: null, lastOutcome: null };
    expect(latestPanelSnapshot([{ ...base, seq: 1, routines: [{ ...r, id: "rt_1" }] }])?.routines[0]?.id).toBe("rt_1");
    expect(latestPanelSnapshot([{ ...base, seq: 2, routines: [r] }])?.routines[0]?.id).toBeUndefined();
    expect(latestPanelSnapshot([{ ...base, seq: 3, routines: [{ ...r, id: 7 }] }])).toBeNull();
  });

  it("addresses an agent by name, or by id when another agent shares the name", () => {
    const a = agent("a1", null, { name: "Writer" });
    const b = agent("b1", null, { name: "writer " });
    const c = agent("c1", null, { name: "Editor" });
    expect(agentCommandKey(c, [a, b, c])).toBe("Editor");
    expect(agentCommandKey(a, [a, b, c])).toBe("a1");
    expect(agentCommandKey(b, [a, b, c])).toBe("b1");
  });
});

describe("routine outcome labels", () => {
  it("maps every daemon outcome to a key translated in every dictionary", async () => {
    // i18n.ts pulls in react-native; read the dictionaries as text instead.
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const { readdirSync } = await import("node:fs");
    // EN/TR/es-419/DE/FR/AR live in i18n.ts; the other eight in lib/locales/.
    const localeDir = resolve(process.cwd(), "lib/locales");
    const source = [resolve(process.cwd(), "lib/i18n.ts"), ...readdirSync(localeDir).filter(f => f.endsWith(".ts")).map(f => resolve(localeDir, f))]
      .map(path => readFileSync(path, "utf8")).join("\n");
    for (const outcome of ROUTINE_OUTCOMES) {
      const key = routineOutcomeKey(outcome)!;
      const values = [...source.matchAll(new RegExp(`"${key.replace(/\./g, "\\.")}": "([^"]+)"`, "g"))].map((m) => m[1]);
      expect(values).toHaveLength(14);
    }
    expect(routineOutcomeKey("something-new")).toBeNull();
    // Effort levels (the snapshot's closed enum) are translated the same way.
    for (const effort of ["none", "low", "medium", "high", "max"]) {
      expect(source.match(new RegExp(`"relayPanel\\.effortLevel\\.${effort}": "`, "g"))).toHaveLength(14);
    }
  });
});

describe("Ilık Grafit status mark and role groups", () => {
  it("never leaves a status as colour only: every state has a distinct glyph", () => {
    const states = ["running", "waiting", "error", "paused", "idle"] as const;
    const glyphs = states.map((s) => agentStatusMark(s).glyph);
    expect(new Set(glyphs).size).toBe(states.length);
    expect(agentStatusMark("running")).toEqual({ tone: "working", glyph: "●" });
    expect(agentStatusMark("waiting").tone).toBe("approval");
    expect(agentStatusMark("error").tone).toBe("error");
  });

  it("groups agents by trimmed, case-insensitive role in first-seen order", () => {
    const groups = groupAgentsByRole([
      agent("a", null, { role: "Engineering" }),
      agent("b", "a", { role: "Support" }),
      agent("c", "a", { role: " engineering " }),
      agent("d", null, { role: "" }),
    ]);
    expect(groups.map((g) => g.role)).toEqual(["Engineering", "Support", ""]);
    expect(groups[0].agents.map((a) => a.id)).toEqual(["a", "c"]);
    expect(groupAgentsByRole([])).toEqual([]);
  });
});
