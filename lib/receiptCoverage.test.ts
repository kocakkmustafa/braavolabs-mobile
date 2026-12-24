import { createElement } from "react";
import { I18nManager } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  View: "View", Text: "Text", Platform: { OS: "ios", select: (o: any) => o.ios }, useColorScheme: () => "light",
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("../components/GlassCard", () => ({ GlassCard: "GlassCard" }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { textMuted: "#111111", textPrimary: "#222222" } }) }));

import { RunReceipts } from "../components/RunReceipts";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { receiptLines, receiptsSettling } from "./receiptCoverage";
import { mountScreen } from "./screenMount";

const agent = (agentId: string, settled: string, recorded: string, outside = "0", short = "0") => ({
  agentId, settledMicroUsd: settled, recordedMicroUsd: recorded, outsideMicroUsd: outside, shortMicroUsd: short,
  matched: outside === "0" && short === "0",
});
const model = (name: string, settled: string, recorded: string | null, outside: string | null = "0", short: string | null = "0") => ({
  model: name, settledMicroUsd: settled, recordedMicroUsd: recorded, outsideMicroUsd: outside, shortMicroUsd: short,
});
const coverage = (o: object = {}) => ({ version: "run-receipt-coverage.v1", heldCalls: 2, pending: 0, unpricedCalls: 0,
  unpricedTokens: { inputTokens: 0, outputTokens: 0 }, toolCharges: 0, outsideMicroUsd: "0", covered: true, ...o });
const match = (o: object = {}) => ({ version: "run-receipt-match.v1", status: "matched", settledMicroUsd: "47", runRecordedMicroUsd: "47",
  unassignedMicroUsd: "0", stepsOverRunMicroUsd: "0", agents: [agent("a", "47", "47")], ...o });
const causes = (o: object = {}) => ({ version: "run-receipt-causes.v1", status: "none", toolMicroUsd: "0", unpricedMicroUsd: "0",
  unexplainedMicroUsd: "0", modelStatus: "matched", agents: [{ agentId: "a", models: [model("m", "47", "47")], otherMicroUsd: "0" }],
  manager: null, ...o });
const usage = (o: object = {}) => ({ version: "run-receipts.v1", operation: "replace", session: null, runId: "r1", status: "partial", revision: 4,
  pending: 0, cancelled: 0, settled: { version: "job-agent-cost.v1", runId: "r1", status: "matched", calls: 2, totalMicroUsd: "47" }, coverage: coverage(), match: match(), causes: causes(), ...o });
const read = (o: object = {}) => receiptLines("r1", { id: "r1", receiptUsage: usage(o) }, t);
const differs = (o: object = {}) => match({ status: "differs", runRecordedMicroUsd: "57", agents: [agent("a", "47", "57", "10")], ...o });
const uncovered = coverage({ covered: false, toolCharges: 1, outsideMicroUsd: "10" });

/** As the server sends it: nothing is compared, so no compared amount and no agent is matched. */
const uncompared = (status: string, o: object = {}) => match({ status, runRecordedMicroUsd: null, unassignedMicroUsd: null, stepsOverRunMicroUsd: null,
  agents: [{ agentId: "a", settledMicroUsd: "47", recordedMicroUsd: null, outsideMicroUsd: null, shortMicroUsd: null, matched: false }], ...o });

afterEach(() => setLocale("en", { persist: false }));

describe("run receipts on the phone (MAL-03, GOZ-04)", () => {
  it("says covered and matched only for a clean finished run", () => {
    expect(read()).toEqual([
      "Covered · nothing outside the receipts on this run",
      "Matched · receipts equal the recorded cost, agent by agent",
      "• a · settled USD\u00a00.000047 · recorded USD\u00a00.000047",
      "Model by model: matched",
    ]);
  });

  it("tells a paid tool from a recording gap", () => {
    const tool = read({ coverage: uncovered, match: differs(), causes: causes({ status: "expected", toolMicroUsd: "10",
      agents: [{ agentId: "a", models: [model("m", "47", "47")], otherMicroUsd: "10" }] }) });
    expect(tool).toContain("Explained · the difference is paid tools or calls without a known price");
    expect(tool).toContain("  Paid tools, no receipt expected: USD\u00a00.000010");
    expect(tool.join("\n")).not.toMatch(/Covered|Matched|Not explained/);
    const gap = read({ coverage: coverage({ covered: false, outsideMicroUsd: "10" }), match: differs(), causes: causes({
      status: "unexplained", unexplainedMicroUsd: "10", modelStatus: "differs",
      agents: [{ agentId: "a", models: [model("m", "40", "57", "17"), model("n", "7", "0", "0", "7")], otherMicroUsd: "3" }],
      manager: { agentId: "a", ownMicroUsd: "40", runLevelMicroUsd: "57" } }) });
    expect(gap).toEqual(expect.arrayContaining([
      "Not explained by any record: USD\u00a00.000010", "Model by model: differs",
      "• a / m · settled USD\u00a00.000040 · recorded USD\u00a00.000057", "    recorded beyond receipts: USD\u00a00.000017",
      "    receipts beyond recorded: USD\u00a00.000007", "• a · recorded without a model: USD\u00a00.000003",
      "Manager · own calls USD\u00a00.000040 · run cost outside the workers USD\u00a00.000057",
    ]));
  });

  it("shows no compared amount while the match is pending or in conflict", () => {
    for (const [status, text] of [["pending", "Match pending"], ["conflict", "Conflict"]]) {
      const lines = read({ causes: null, coverage: coverage({ covered: false, outsideMicroUsd: null }),
        match: uncompared(status!) });
      expect(lines).toEqual(["Not covered", "  Cost outside receipts: not known yet", expect.stringContaining(text!)]);
    }
  });

  it("shows open holds and unpriced calls as counts, also before anything settled", () => {
    expect(read({ pending: 1, revision: 1, settled: null, causes: null,
      coverage: coverage({ covered: false, heldCalls: 1, pending: 1, unpricedCalls: 2, unpricedTokens: null, outsideMicroUsd: null }),
      match: match({ status: "pending", settledMicroUsd: "0", runRecordedMicroUsd: null, unassignedMicroUsd: null, stepsOverRunMicroUsd: null, agents: [] }) }))
      .toEqual(["Not covered", "  Open holds (no amount yet): 1", "  Calls without a known price: 2", "  Their tokens: unknown",
        "  Cost outside receipts: not known yet", "Match pending · nothing is compared until the run finishes"]);
  });

  it("never reads a malformed or contradicting block as covered or matched", () => {
    const bad: object[] = [
      { coverage: undefined }, { coverage: coverage({ toolCharges: 1 }) }, { coverage: coverage({ outsideMicroUsd: null }) },
      { coverage: coverage({ heldCalls: 3 }) }, { coverage: coverage({ version: "v2" }) },
    ];
    for (const o of bad) expect(read(o)[0]).toBe("Coverage unavailable");
    const worse: object[] = [
      { match: undefined }, { match: match({ unassignedMicroUsd: "1" }) }, { match: match({ settledMicroUsd: "46" }) },
      { match: match({ runRecordedMicroUsd: null }) }, { match: match({ agents: [agent("a", "47", "48")] }) },
      { match: match({ agents: [agent("a", "20", "20"), agent("a", "27", "27")] }) }, { match: match({ status: "fine" }) },
      { match: match({ agents: [] }) }, { match: differs({ agents: [agent("a", "47", "47")], runRecordedMicroUsd: "47" }) },
    ];
    for (const o of worse) {
      expect(read(o).slice(1)).toEqual(["Match unavailable"]);
    }
    const unclear: object[] = [
      { version: "v2" }, { status: "expected", unexplainedMicroUsd: "4" }, { status: "none", toolMicroUsd: "4" },
      { status: "unexplained" }, { agents: [{ agentId: "a", models: [model("m", "47", null, null, null)], otherMicroUsd: null }] },
      { agents: [{ agentId: "a", models: [model("m", "47", "50", "3")], otherMicroUsd: "0" }] }, { toolMicroUsd: "-1" },
      // Explained by nothing; matched without a full record; other receipts than the match compared.
      { status: "expected", toolMicroUsd: "0" }, { agents: [{ agentId: "a", models: [model("m", "47", "47")], otherMicroUsd: null }] }, { agents: [] },
      { agents: [{ agentId: "a", models: [model("m", "46", "46")], otherMicroUsd: "0" }] },
      { agents: [{ agentId: "b", models: [model("m", "47", "47")], otherMicroUsd: "0" }] },
    ];
    for (const o of unclear) {
      const explained = { status: "expected", toolMicroUsd: "10", ...o };
      expect(read({ match: differs(), causes: causes(explained) }).slice(-2), JSON.stringify(o))
        .toEqual(["The reason for the difference is not known", "Model by model: not known"]);
      // Beside a match there is no difference, so no missing reason either.
      expect(read({ causes: causes(o) }).slice(2), JSON.stringify(o)).toEqual([expect.stringContaining("• a"), "Model by model: not known"]);
    }
    // The match differs, yet the server names no cause at all.
    expect(read({ match: differs() })).toContain("The reason for the difference is not known");
  });

  it("rejects receipts of another run, a gap that is not whole, and coverage beside a gap", () => {
    const own = { version: "job-agent-cost.v1", runId: "r1", status: "matched", calls: 2, totalMicroUsd: "47" };
    for (const o of [{ settled: { ...own, runId: "r2" } }, { settled: { ...own, status: "conflict" } }, { settled: { ...own, version: "v2" } }, { revision: 5 }]) {
      expect(read(o), JSON.stringify(o)).toEqual(["Coverage unavailable", "Match unavailable"]);
    }
    expect(read({ match: differs({ runRecordedMicroUsd: "1000000" }) })[1]).toBe("Match unavailable");
    expect(read({ match: differs() })[0]).toBe("Coverage unavailable");
    expect(read({ match: uncompared("pending") })[0]).toBe("Coverage unavailable");
    // Nor beside a paid tool, or a model that cost more than its receipts while another one cost less.
    expect(read({ causes: causes({ status: "expected", toolMicroUsd: "10" }) })[0]).toBe("Coverage unavailable");
    expect(read({ causes: causes({ status: "unexplained", unexplainedMicroUsd: "7", modelStatus: "differs",
      agents: [{ agentId: "a", models: [model("m", "47", "40", "0", "7"), model("n", "0", "7", "7")], otherMicroUsd: "0" }] }) })[0]).toBe("Coverage unavailable");
    // Not compared, yet with a compared amount or another total: no such answer.
    for (const status of ["pending", "conflict"]) for (const o of [{ runRecordedMicroUsd: "5" }, { settledMicroUsd: "999" }, { agents: [agent("a", "47", "47")] }]) {
      expect(read({ match: uncompared(status, o), causes: null, coverage: coverage({ covered: false, outsideMicroUsd: null }) })[2], JSON.stringify(o)).toBe("Match unavailable");
    }
    // Rounding can leave a priced call beside equal totals: no difference is explained then.
    expect(read({ coverage: coverage({ covered: false, unpricedCalls: 1 }), causes: causes({ status: "expected", unpricedMicroUsd: "1" }) }).join("\n")).not.toContain("the difference is");
    // The run cost on no step is the short step's own: covered, though the rows differ.
    expect(read({ match: match({ status: "differs", unassignedMicroUsd: "47", agents: [agent("a", "47", "0", "0", "47")] }) })[0]).toMatch(/^Covered/);
  });

  it("keeps the server's own unknown, and the model comparison when only the reason is missing", () => {
    expect(read({ causes: causes({ status: "unknown", unpricedMicroUsd: null, unexplainedMicroUsd: null }) }).slice(-2))
      .toEqual(["Whether every cost is explained is not known", "Model by model: matched"]);
    const named = (otherMicroUsd: string, recorded = "47") => causes({ agents: [{ agentId: "a", models: [model("m", "47", recorded)], otherMicroUsd }] });
    expect(read({ match: differs(), causes: named("10") }).slice(-2)).toEqual(["The reason for the difference is not known", "Model by model: matched"]);
    // "Matched" beside recorded cost that no line names, or names twice, is not believed.
    for (const other of ["0", "9", "11"]) {
      expect(read({ match: differs(), causes: named(other) }).slice(-1), other).toEqual(["Model by model: not known"]);
    }
    expect(read({ causes: named("900") }).slice(-1)).toEqual(["Model by model: not known"]);
    // The estimate of a call without a known price can round by one micro.
    const rounded = coverage({ covered: false, unpricedCalls: 1, toolCharges: 1, outsideMicroUsd: "10" });
    expect(read({ coverage: rounded, match: differs(), causes: named("11") }).slice(-1)).toEqual(["Model by model: matched"]);
  });

  it("does not read models as matched beside cost that no record explains", () => {
    expect(read({ match: differs(), causes: causes({ status: "unexplained", unexplainedMicroUsd: "10",
      agents: [{ agentId: "a", models: [model("m", "47", "47")], otherMicroUsd: "10" }] }) }).slice(-1)).toEqual(["Model by model: not known"]);
  });

  it("does not read a run as covered beside the cost of a call without a known price", () => {
    expect(read({ causes: causes({ status: "expected", unpricedMicroUsd: "5" }) })[0]).toBe("Coverage unavailable");
  });

  it("asks for another read only while an ended run's receipts are still open", () => {
    const settling = (o: object) => receiptsSettling("r1", { id: "r1", receiptUsage: usage(o) });
    expect(settling({})).toBe(false);
    expect(settling({ pending: 1 })).toBe(true);
    expect(settling({ match: match({ status: "pending" }) })).toBe(true);
    // A deleted agent's conflict hides a step that is still running: the coverage says so.
    expect(settling({ match: uncompared("conflict"), coverage: coverage({ covered: false, outsideMicroUsd: null }) })).toBe(true);
    expect(settling({ match: uncompared("conflict") })).toBe(false);
    expect(settling({ pending: 1, status: "unknown" })).toBe(false);
    for (const detail of [null, { id: "r1" }, { id: "r2", receiptUsage: usage({ pending: 1 }) }]) expect(receiptsSettling("r1", detail)).toBe(false);
  });

  it("says a gap together with its agent, and isolates names and amounts in Arabic", () => {
    const show = () => mountScreen(() => createElement(RunReceipts, { runId: "r1", detail: { id: "r1", receiptUsage: usage({ coverage: uncovered, match: differs() }) } }))
      .all().filter(n => n.type === "Text");
    expect(show().map(n => n.children.join(""))).toContain("• a · settled USD\u00a00.000047 · recorded USD\u00a00.000057\n    recorded beyond receipts: USD\u00a00.000010");
    setLocale("ar", { persist: false });
    expect(show().every(n => n.props.style.writingDirection === "rtl")).toBe(true);
    const side = () => [...new Set(show().map(n => n.props.style.textAlign))];
    expect(side()).toEqual(["right"]);
    // Once the app runs mirrored, React Native swaps the two for text as well.
    const layout = I18nManager as { isRTL: boolean };
    layout.isRTL = true;
    try {
      expect(side()).toEqual(["left"]);
      setLocale("en", { persist: false });
      expect(side()).toEqual(["right"]);
      setLocale("ar", { persist: false });
    } finally { layout.isRTL = false; }
    expect(show().map(n => n.children.join("")).join("\n")).toContain("\u2068USD\u00a00.000010\u2069");
  });

  it("says not known for a run from before the per-model record", () => {
    const lines = read({ causes: causes({ modelStatus: "unknown",
      agents: [{ agentId: "a", models: [model("m", "47", null, null, null)], otherMicroUsd: null }] }) });
    expect(lines.slice(-1)).toEqual(["Model by model: not known"]);
  });

  it("draws nothing without receipts for this very run, and an older server has no causes", () => {
    expect(receiptLines("r1", { id: "r1" }, t)).toEqual([]);
    expect(receiptLines("r1", null, t)).toEqual([]);
    expect(receiptLines("r2", { id: "r2", receiptUsage: usage() }, t)).toEqual([]);
    expect(receiptLines("r1", { id: "r1", receiptUsage: usage({ status: "unknown" }) }, t)).toEqual([]);
    expect(read({ causes: undefined })).toHaveLength(3);
    expect(mountScreen(() => createElement(RunReceipts, { runId: "r1", detail: { id: "r1" } })).all().filter(n => n.type === "Text")).toEqual([]);
  });

  it("speaks every language, with every amount kept", () => {
    const detail = { id: "r1", receiptUsage: usage({ coverage: uncovered, match: differs(), causes: causes({ status: "expected", toolMicroUsd: "10",
      agents: [{ agentId: "a", models: [model("m", "47", "47")], otherMicroUsd: "10" }] }) }) };
    const seen = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const texts = mountScreen(() => createElement(RunReceipts, { runId: "r1", detail })).all().filter(n => n.type === "Text")
        .map(n => n.children.join(""));
      const all = texts.join("\n");
      expect(texts[0]).toBe(t("receipt.title"));
      expect(all).toContain("USD\u00a00.000010");
      expect(all).not.toMatch(/receipt\.|\{\w+\}/);
      seen.add(all);
    }
    expect(seen.size).toBe(14);
  });
});
