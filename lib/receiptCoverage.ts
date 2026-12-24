// MAL-03 + GOZ-04: display of run-receipt-coverage.v1, run-receipt-match.v1 and
// run-receipt-causes.v1 (platform receipt-coverage.md, receipt-match.md), with the
// words of the desktop app (src/receiptCoverage.ts). Shown only when the server
// sends receipts for the run, so nothing changes without them. Strict: an absent or
// malformed block is "unavailable", never "covered" or "matched". Every amount is
// the server's own; nothing is added up here.
type Row = Record<string, unknown>;
export type Say = (key: string, vars?: Record<string, string>) => string;

const row = (x: unknown): x is Row => !!x && typeof x === "object" && !Array.isArray(x);
const count = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const money = (x: unknown): x is string => typeof x === "string" && /^(0|[1-9]\d{0,39})$/.test(x);
const maybeMoney = (x: unknown): x is string | null => x === null || money(x);
const label = (x: unknown, size = 160): x is string =>
  typeof x === "string" && !!x && x.length <= size && x.trim() === x &&
  !/[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(x);
const runKey = (x: unknown): x is string => typeof x === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(x);
const ZERO = BigInt(0);

function usd(x: string) {
  const padded = x.padStart(7, "0");
  return "USD\u00a0" + padded.slice(0, -6) + "." + padded.slice(-6);
}

export type RunCoverage = {
  heldCalls: number; pending: number; unpricedCalls: number;
  unpricedTokens: { inputTokens: number; outputTokens: number } | null;
  toolCharges: number; outsideMicroUsd: string | null; covered: boolean;
};

export function parseRunCoverage(x: unknown): RunCoverage | null {
  if (!row(x) || x.version !== "run-receipt-coverage.v1" || !count(x.heldCalls) || !count(x.pending) ||
      x.pending > x.heldCalls || !count(x.unpricedCalls) || !count(x.toolCharges) ||
      !maybeMoney(x.outsideMicroUsd) || typeof x.covered !== "boolean") return null;
  let unpricedTokens: RunCoverage["unpricedTokens"] = null;
  if (x.unpricedTokens !== null) {
    const u = x.unpricedTokens;
    if (!row(u) || !count(u.inputTokens) || !count(u.outputTokens)) return null;
    unpricedTokens = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
  }
  // Outside cost is unknown while any hold is open (contract).
  if (x.pending > 0 && x.outsideMicroUsd !== null) return null;
  // A covered run has nothing outside the receipts: anything else is not a covered run.
  if (x.covered && (x.pending !== 0 || x.unpricedCalls !== 0 || x.toolCharges !== 0 || x.outsideMicroUsd !== "0")) return null;
  return { heldCalls: x.heldCalls, pending: x.pending, unpricedCalls: x.unpricedCalls, unpricedTokens,
    toolCharges: x.toolCharges, outsideMicroUsd: x.outsideMicroUsd, covered: x.covered };
}

type Amounts = { settledMicroUsd: string; recordedMicroUsd: string; outsideMicroUsd: string; shortMicroUsd: string };
export type MatchAgent = Amounts & { agentId: string; matched: boolean };
export type RunMatch =
  | { status: "pending" | "conflict"; settledMicroUsd: string }
  | { status: "matched" | "differs"; settledMicroUsd: string; unassignedMicroUsd: string; stepsOverRunMicroUsd: string; agents: MatchAgent[] };

export function parseRunMatch(x: unknown): RunMatch | null {
  if (!row(x) || x.version !== "run-receipt-match.v1" || !money(x.settledMicroUsd) ||
      !maybeMoney(x.runRecordedMicroUsd) || !maybeMoney(x.unassignedMicroUsd) ||
      !maybeMoney(x.stepsOverRunMicroUsd) || !Array.isArray(x.agents) || x.agents.length > 1000 ||
      !x.agents.every((a: unknown) => row(a) && label(a.agentId) && money(a.settledMicroUsd) && maybeMoney(a.recordedMicroUsd) &&
        maybeMoney(a.outsideMicroUsd) && maybeMoney(a.shortMicroUsd) && typeof a.matched === "boolean")) return null;
  const status = x.status;
  // Pending and conflict compare nothing: a compared amount beside them is no such answer.
  if (status === "pending" || status === "conflict") {
    return [x.runRecordedMicroUsd, x.unassignedMicroUsd, x.stepsOverRunMicroUsd].every(v => v === null) &&
      (x.agents as Row[]).every(a => a.recordedMicroUsd === null && a.outsideMicroUsd === null && a.shortMicroUsd === null && a.matched === false)
      ? { status, settledMicroUsd: x.settledMicroUsd } : null;
  }
  if (status !== "matched" && status !== "differs") return null;
  if (x.runRecordedMicroUsd === null || x.unassignedMicroUsd === null || x.stepsOverRunMicroUsd === null) return null;
  const seen = new Set<string>();
  const agents: MatchAgent[] = [];
  let settled = ZERO;
  for (const a of x.agents as unknown[]) {
    if (!row(a) || !label(a.agentId) || seen.has(a.agentId) || !money(a.settledMicroUsd) || !money(a.recordedMicroUsd) ||
        !money(a.outsideMicroUsd) || !money(a.shortMicroUsd) || typeof a.matched !== "boolean") return null;
    if (BigInt(a.recordedMicroUsd) - BigInt(a.settledMicroUsd) !== BigInt(a.outsideMicroUsd) - BigInt(a.shortMicroUsd) ||
        a.matched !== (a.outsideMicroUsd === "0" && a.shortMicroUsd === "0")) return null;
    seen.add(a.agentId);
    settled += BigInt(a.settledMicroUsd);
    agents.push({ agentId: a.agentId, settledMicroUsd: a.settledMicroUsd, recordedMicroUsd: a.recordedMicroUsd,
      outsideMicroUsd: a.outsideMicroUsd, shortMicroUsd: a.shortMicroUsd, matched: a.matched });
  }
  const clean = x.unassignedMicroUsd === "0" && x.stepsOverRunMicroUsd === "0" && agents.every(a => a.matched);
  // `matched` only for a clean run; a clean run is never `differs`.
  if ((status === "matched") !== clean || settled !== BigInt(x.settledMicroUsd)) return null;
  // The parts are the run's own cost, or the shown gap is not the whole gap.
  if (agents.reduce((n, a) => n + BigInt(a.recordedMicroUsd), ZERO) + BigInt(x.unassignedMicroUsd) - BigInt(x.stepsOverRunMicroUsd)
      !== BigInt(x.runRecordedMicroUsd)) return null;
  return { status, settledMicroUsd: x.settledMicroUsd, unassignedMicroUsd: x.unassignedMicroUsd,
    stepsOverRunMicroUsd: x.stepsOverRunMicroUsd, agents };
}

export type RunCauses = {
  status: "none" | "expected" | "unexplained" | "unknown";
  toolMicroUsd: string | null; unpricedMicroUsd: string | null; unexplainedMicroUsd: string | null;
  modelStatus: "matched" | "differs" | "unknown";
  models: (Amounts & { agentId: string; model: string })[];
  others: { agentId: string; otherMicroUsd: string }[];
  /** Settled per agent over its models: only checked against the match block, never shown. */
  settled: Map<string, bigint>;
  manager: { ownMicroUsd: string; runLevelMicroUsd: string } | null;
};

export function parseRunCauses(x: unknown): RunCauses | null {
  if (!row(x) || x.version !== "run-receipt-causes.v1" || !maybeMoney(x.toolMicroUsd) || !maybeMoney(x.unpricedMicroUsd) ||
      !maybeMoney(x.unexplainedMicroUsd) || !Array.isArray(x.agents) || x.agents.length > 1000) return null;
  const { status, modelStatus } = x;
  if (status !== "none" && status !== "expected" && status !== "unexplained" && status !== "unknown") return null;
  if (modelStatus !== "matched" && modelStatus !== "differs" && modelStatus !== "unknown") return null;
  if ((status === "unknown") !== (x.unexplainedMicroUsd === null)) return null;
  if ((status === "unexplained") !== (x.unexplainedMicroUsd !== null && x.unexplainedMicroUsd !== "0")) return null;
  if (status !== "unknown" && (x.toolMicroUsd === null || x.unpricedMicroUsd === null)) return null;
  // "none" names no amount and "expected" names at least one; anything else explains nothing.
  if ((status === "none" || status === "expected") &&
      (status === "none") !== (x.toolMicroUsd === "0" && x.unpricedMicroUsd === "0")) return null;
  // Cost on no record is cost on no model.
  if (status === "unexplained" && modelStatus === "matched") return null;
  const models: RunCauses["models"] = [];
  const others: RunCauses["others"] = [];
  const settled = new Map<string, bigint>();
  const seen = new Set<string>();
  for (const a of x.agents as unknown[]) {
    if (!row(a) || !label(a.agentId) || seen.has(a.agentId) || !Array.isArray(a.models) || !maybeMoney(a.otherMicroUsd)) return null;
    if (modelStatus === "matched" && a.otherMicroUsd === null) return null;
    seen.add(a.agentId);
    const names = new Set<string>();
    let paid = ZERO;
    for (const m of a.models as unknown[]) {
      if (!row(m) || !label(m.model, 256) || names.has(m.model) || !money(m.settledMicroUsd) || !maybeMoney(m.recordedMicroUsd) ||
          !maybeMoney(m.outsideMicroUsd) || !maybeMoney(m.shortMicroUsd)) return null;
      names.add(m.model);
      paid += BigInt(m.settledMicroUsd);
      if (m.recordedMicroUsd === null || m.outsideMicroUsd === null || m.shortMicroUsd === null) {
        if (modelStatus === "matched") return null;
        continue;
      }
      if (BigInt(m.recordedMicroUsd) - BigInt(m.settledMicroUsd) !== BigInt(m.outsideMicroUsd) - BigInt(m.shortMicroUsd)) return null;
      if (modelStatus === "matched" && (m.outsideMicroUsd !== "0" || m.shortMicroUsd !== "0")) return null;
      models.push({ agentId: a.agentId, model: m.model, settledMicroUsd: m.settledMicroUsd, recordedMicroUsd: m.recordedMicroUsd,
        outsideMicroUsd: m.outsideMicroUsd, shortMicroUsd: m.shortMicroUsd });
    }
    settled.set(a.agentId, paid);
    if (a.otherMicroUsd !== null) others.push({ agentId: a.agentId, otherMicroUsd: a.otherMicroUsd });
  }
  let manager: RunCauses["manager"] = null;
  if (x.manager !== null) {
    const m = x.manager;
    if (!row(m) || !label(m.agentId) || !maybeMoney(m.ownMicroUsd) || !money(m.runLevelMicroUsd)) return null;
    if (m.ownMicroUsd !== null) manager = { ownMicroUsd: m.ownMicroUsd, runLevelMicroUsd: m.runLevelMicroUsd };
  }
  return { status, toolMicroUsd: x.toolMicroUsd, unpricedMicroUsd: x.unpricedMicroUsd, unexplainedMicroUsd: x.unexplainedMicroUsd,
    modelStatus, models, others, manager, settled };
}

export function coverageLines(c: RunCoverage | null, t: Say): string[] {
  if (!c) return [t("receipt.coverage.unavailable")];
  if (c.covered) return [t("receipt.coverage.covered")];
  const lines = [t("receipt.coverage.not")];
  if (c.pending) lines.push("  " + t("receipt.coverage.pending", { count: String(c.pending) }));
  if (c.unpricedCalls) {
    lines.push("  " + t("receipt.coverage.unpriced", { count: String(c.unpricedCalls) }));
    lines.push("  " + (c.unpricedTokens
      ? t("receipt.coverage.tokens", { input: String(c.unpricedTokens.inputTokens), output: String(c.unpricedTokens.outputTokens) })
      : t("receipt.coverage.tokensUnknown")));
  }
  if (c.toolCharges) lines.push("  " + t("receipt.coverage.tools", { count: String(c.toolCharges) }));
  if (c.outsideMicroUsd === null) lines.push("  " + t("receipt.coverage.outsideUnknown"));
  else if (c.outsideMicroUsd !== "0") lines.push("  " + t("receipt.coverage.outside", { amount: usd(c.outsideMicroUsd) }));
  return lines;
}

function amountLines(name: string, a: Amounts, t: Say): string[] {
  const lines = ["• " + t("receipt.match.agent", { agent: name, settled: usd(a.settledMicroUsd), recorded: usd(a.recordedMicroUsd) })];
  if (a.outsideMicroUsd !== "0") lines.push("    " + t("receipt.match.outside", { amount: usd(a.outsideMicroUsd) }));
  if (a.shortMicroUsd !== "0") lines.push("    " + t("receipt.match.short", { amount: usd(a.shortMicroUsd) }));
  return lines;
}

export function matchLines(m: RunMatch | null, t: Say): string[] {
  if (!m) return [t("receipt.match.unavailable")];
  if (!("agents" in m)) return [m.status === "pending" ? t("receipt.match.pending") : t("receipt.match.conflict")];
  const lines = [m.status === "matched" ? t("receipt.match.matched") : t("receipt.match.differs")];
  for (const a of m.agents) lines.push(...amountLines(a.agentId, a, t));
  if (m.unassignedMicroUsd !== "0") lines.push(t("receipt.match.unassigned", { amount: usd(m.unassignedMicroUsd) }));
  if (m.stepsOverRunMicroUsd !== "0") lines.push(t("receipt.match.stepsOver", { amount: usd(m.stepsOverRunMicroUsd) }));
  return lines;
}

/**
 * Causes are read only beside a finished comparison, and only when they agree with it. Null = nothing usable.
 * `rounded`: calls without a known price; the estimate of each one can round by one micro.
 */
function agreeingCauses(match: RunMatch | null, sent: unknown, rounded: number): RunCauses | null {
  const causes = parseRunCauses(sent);
  if (!causes || !match || !("agents" in match)) return null;
  const paid = new Map(match.agents.map(a => [a.agentId, BigInt(a.settledMicroUsd)]));
  for (const id of new Set([...paid.keys(), ...causes.settled.keys()])) {
    if ((paid.get(id) ?? ZERO) !== (causes.settled.get(id) ?? ZERO)) return null;
  }
  // "Matched" leaves no recorded cost unnamed: the models and the cost without a model are the agent's recorded cost.
  if (causes.modelStatus === "matched") {
    for (const id of new Set([...paid.keys(), ...causes.settled.keys()])) {
      const recorded = match.agents.find(a => a.agentId === id)?.recordedMicroUsd ?? "0";
      const named = [...causes.models.filter(m => m.agentId === id).map(m => m.recordedMicroUsd),
        ...causes.others.filter(o => o.agentId === id).map(o => o.otherMicroUsd)].reduce((n, v) => n + BigInt(v), ZERO);
      const gap = named - BigInt(recorded);
      if (gap < ZERO || gap > BigInt(rounded)) return null;
    }
  }
  return causes;
}

/** Why recorded cost is not the receipts, and the same comparison model by model. Null = the server sent something unreadable. */
export function causeLines(c: RunCauses | null, differs: boolean, t: Say): string[] {
  // Without a difference there is no reason to miss.
  const reason = differs ? [t("receipt.causes.unknown")] : [];
  if (!c) return [...reason, t("receipt.models.unknown")];
  const lines: string[] = [];
  if (c.status === "unknown") lines.push(...(differs ? reason : [t("receipt.causes.unsure")]));
  if (c.status === "none") lines.push(...reason);
  // Rounding can leave a priced call beside equal totals: then there is no difference to explain.
  if (c.status === "expected" && differs) lines.push(t("receipt.causes.expected"));
  if (c.status === "unexplained" && c.unexplainedMicroUsd !== null) {
    lines.push(t("receipt.causes.unexplained", { amount: usd(c.unexplainedMicroUsd) }));
  }
  if (c.toolMicroUsd !== null && c.toolMicroUsd !== "0") lines.push("  " + t("receipt.causes.tools", { amount: usd(c.toolMicroUsd) }));
  if (c.unpricedMicroUsd !== null && c.unpricedMicroUsd !== "0") {
    lines.push("  " + t("receipt.causes.unpriced", { amount: usd(c.unpricedMicroUsd) }));
  }
  lines.push(c.modelStatus === "matched" ? t("receipt.models.matched")
    : c.modelStatus === "differs" ? t("receipt.models.differs") : t("receipt.models.unknown"));
  if (c.modelStatus !== "matched") {
    for (const m of c.models) {
      if (m.outsideMicroUsd !== "0" || m.shortMicroUsd !== "0") lines.push(...amountLines(m.agentId + " / " + m.model, m, t));
    }
    for (const o of c.others) {
      if (o.otherMicroUsd !== "0") lines.push("• " + t("receipt.models.other", { agent: o.agentId, amount: usd(o.otherMicroUsd) }));
    }
  }
  if (c.manager && c.manager.ownMicroUsd !== c.manager.runLevelMicroUsd) {
    lines.push(t("receipt.models.manager", { own: usd(c.manager.ownMicroUsd), run: usd(c.manager.runLevelMicroUsd) }));
  }
  return lines;
}

/** A covered run was compared, and any cost beyond receipts is a short step's own lost row write (never more than it is short). */
function deniesCoverage(match: RunMatch, causes: RunCauses | null): boolean {
  // A paid tool, a call without a price, or a model that cost more than its receipts, is outside them.
  if (causes && ((causes.toolMicroUsd ?? "0") !== "0" || (causes.unpricedMicroUsd ?? "0") !== "0" || causes.models.some(m => m.outsideMicroUsd !== "0"))) return true;
  if (match.status === "pending") return true;
  if (!("agents" in match)) return false;
  const sum = (key: "outsideMicroUsd" | "shortMicroUsd") => match.agents.reduce((n, a) => n + BigInt(a[key]), ZERO);
  return sum("outsideMicroUsd") + BigInt(match.unassignedMicroUsd) > sum("shortMicroUsd");
}

/** The blocks must agree with the snapshot around them, or they read as unavailable. */
function agreeing(usage: Row) {
  const settled = usage.settled;
  // Only this run's own matched receipts, at the revision they add up to.
  const own = row(settled) && settled.version === "job-agent-cost.v1" && settled.runId === usage.runId && settled.status === "matched";
  const settledCalls = settled === null ? 0 : own && count(settled.calls) ? settled.calls : null;
  const settledTotal = settled === null ? "0" : own && money(settled.totalMicroUsd) ? settled.totalMicroUsd : null;
  const open = count(usage.pending) ? usage.pending : null;
  const cancelled = count(usage.cancelled) ? usage.cancelled : null;
  const calls = open === null || cancelled === null || settledCalls === null || usage.revision !== open + 2 * (cancelled + settledCalls)
    ? null : open + cancelled + settledCalls;
  let coverage = parseRunCoverage(usage.coverage);
  if (coverage && (calls === null || coverage.pending !== open || coverage.heldCalls !== calls)) coverage = null;
  let match = parseRunMatch(usage.match);
  if (match && (settledTotal === null || calls === null || open === null ||
      match.settledMicroUsd !== settledTotal || ("agents" in match && open > 0))) match = null;
  if (coverage?.covered && match && deniesCoverage(match, parseRunCauses(usage.causes))) coverage = null;
  return { coverage, match };
}

/** Coverage, match and causes of this run's own receipts. Empty when the server sent no receipts for it. */
export function receiptLines(runId: string, detail: unknown, t: Say): string[] {
  if (!runKey(runId) || !row(detail) || detail.id !== runId) return [];
  const usage = detail.receiptUsage;
  if (!row(usage) || usage.version !== "run-receipts.v1" || usage.runId !== runId || usage.status !== "partial") return [];
  const { coverage, match } = agreeing(usage);
  const lines = [...coverageLines(coverage, t), ...matchLines(match, t)];
  // An older server sends no causes; without a finished comparison there is nothing to explain.
  if (match && "agents" in match && usage.causes !== undefined && usage.causes !== null) {
    lines.push(...causeLines(agreeingCauses(match, usage.causes, coverage?.unpricedCalls ?? 0), match.status === "differs", t));
  }
  return lines;
}

/** The run ended, but its receipts were read before the last hold closed or the last step stopped: worth another read. */
export function receiptsSettling(runId: string, detail: unknown): boolean {
  const usage = row(detail) && detail.id === runId ? detail.receiptUsage : null;
  if (!row(usage) || usage.version !== "run-receipts.v1" || usage.runId !== runId || usage.status !== "partial") return false;
  if (count(usage.pending) && usage.pending > 0) return true;
  if (!row(usage.match)) return false;
  // A conflict hides that a step is still running; its coverage is then not known yet.
  return usage.match.status === "pending" ||
    (usage.match.status === "conflict" && row(usage.coverage) && usage.coverage.outsideMicroUsd === null);
}
