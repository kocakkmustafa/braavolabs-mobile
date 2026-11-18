import { describe, expect, it } from "vitest";
import { buildNowSections, nowRowRoute, NOW_ROW_CAP } from "./nowModel";
import { filterConversations, groupConversations, recencyOf, valarThreadEntry } from "./drawerGroups";
import type { InboxRun } from "./inboxModel";

const run = (id: string, name?: string, company?: string): InboxRun => ({
  id, pipelineId: "p", status: "RUNNING", state: null, resultStatus: null,
  createdAt: "2026-11-18T00:00:00Z", updatedAt: "2026-11-18T00:00:00Z", bucket: null,
  pipeline: name ? { id: "p", name, company: company ? { id: "c", name: company } : null } : null,
});

describe("Şu an sections", () => {
  it("orders approval, error, working and drops empty sections", () => {
    const sections = buildNowSections({ needs_approval: [run("a", "Bülten", "AI Şirketim")], stuck: [], working: [run("w")] });
    expect(sections.map((s) => s.kind)).toEqual(["approval", "working"]);
    expect(sections[0].rows[0]).toEqual({ id: "a", kind: "approval", title: "Bülten", company: "AI Şirketim" });
    expect(sections[1].rows[0].title).toBeNull();
  });
  it("returns no sections for no data (honest empty state) and caps long lists", () => {
    expect(buildNowSections({ needs_approval: [], stuck: [], working: [] })).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => run(`r${i}`));
    const [section] = buildNowSections({ needs_approval: [], stuck: many, working: [] });
    expect(section.total).toBe(9);
    expect(section.rows).toHaveLength(NOW_ROW_CAP);
  });
  it("routes approvals to the approvals screen and others to the run page", () => {
    expect(nowRowRoute({ id: "x", kind: "approval", title: null, company: null })).toBe("/(tabs)/approvals");
    expect(nowRowRoute({ id: "a/b", kind: "error", title: null, company: null })).toBe("/runs/a%2Fb");
  });
});

describe("drawer conversation groups", () => {
  const now = new Date(2026, 10, 18, 15, 0, 0).getTime();
  const day = 86_400_000;
  it("buckets by calendar day", () => {
    expect(recencyOf(now - 3600_000, now)).toBe("today");
    expect(recencyOf(now - day, now)).toBe("yesterday");
    expect(recencyOf(now - 4 * day, now)).toBe("week");
    expect(recencyOf(now - 30 * day, now)).toBe("older");
  });
  it("groups newest first, filters and builds the Valar thread entry", () => {
    const groups = groupConversations([{ id: "1", title: "A", at: now - 30 * day }, { id: "2", title: "B", at: now }], now);
    expect(groups.map((g) => g.key)).toEqual(["today", "older"]);
    expect(filterConversations([{ id: "1", title: "Haftalık bülten", at: 1 }], "BÜLT")).toHaveLength(1);
    expect(valarThreadEntry([], "x")).toEqual([]);
    expect(valarThreadEntry([{ role: "user", text: "  Merhaba   dünya ", at: 5 }, { role: "assistant", text: "Selam", at: 9 }], "x"))
      .toEqual([{ id: "valar-thread", title: "Merhaba dünya", at: 9 }]);
  });
});
