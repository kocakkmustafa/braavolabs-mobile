import { describe, it, expect, vi, beforeAll } from "vitest";

/**
 * Exercises the MOCK_MODE fixtures for the relay companion endpoints
 * (lib/api.ts's MOCK_RELAY_SESSIONS / MOCK_RELAY_EVENTS). MOCK_MODE is a
 * module-level `const` resolved from process.env.EXPO_PUBLIC_MOCK at import
 * time, so the env var must be set BEFORE api.ts is first evaluated — a
 * dynamic import() inside beforeAll (after setting the var) does that,
 * since vitest gives each test file its own module registry.
 */
vi.mock("./i18n", () => ({ t: (k: string) => k, getLocale: () => "en" }));

let api: typeof import("./api")["api"];

beforeAll(async () => {
  process.env.EXPO_PUBLIC_MOCK = "1";
  const mod = await import("./api");
  api = mod.api;
});

describe("Relay companion MOCK_MODE fixtures", () => {
  it("listRelaySessions returns non-empty representative sessions (desktop + cli)", async () => {
    const { sessions } = await api.listRelaySessions("mock-token");
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.some((s) => s.surface === "desktop")).toBe(true);
    expect(sessions.some((s) => s.surface === "cli")).toBe(true);
  });

  it("pollRelayEvents pages forward: after=0 returns the full scripted burst, seq strictly greater than `after`", async () => {
    const first = await api.pollRelayEvents("mock-token", "mock-relay-cli-1", 0);
    expect(first.events.length).toBeGreaterThan(0);
    expect(first.events.every((e) => e.seq > 0)).toBe(true);
    expect(first.lastSeq).toBe(Math.max(...first.events.map((e) => e.seq)));
  });

  it("pollRelayEvents: cli session's fixture ends in a status:'ended' event -> ended flips true once fully consumed", async () => {
    const first = await api.pollRelayEvents("mock-token", "mock-relay-cli-1", 0);
    expect(first.ended).toBe(false); // hasn't consumed the burst yet on this call
    const second = await api.pollRelayEvents("mock-token", "mock-relay-cli-1", first.lastSeq);
    expect(second.events).toEqual([]);
    expect(second.ended).toBe(true);
  });

  it("pollRelayEvents: desktop session ends on a pending approval -> stays live (ended never flips) so Allow/Deny is exercisable", async () => {
    const first = await api.pollRelayEvents("mock-token", "mock-relay-desktop-1", 0);
    expect(first.events.some((e) => e.type === "approval-request")).toBe(true);
    const second = await api.pollRelayEvents("mock-token", "mock-relay-desktop-1", first.lastSeq);
    expect(second.ended).toBe(false);
  });

  it("sendRelayCommand acknowledges steer/approve/reject/kill in mock mode", async () => {
    const steer = await api.sendRelayCommand("mock-token", "mock-relay-desktop-1", {
      type: "steer",
      message: "hi",
    });
    const approve = await api.sendRelayCommand("mock-token", "mock-relay-desktop-1", {
      type: "approve",
      actionId: "mock-action-1",
    });
    const kill = await api.sendRelayCommand("mock-token", "mock-relay-cli-1", { type: "kill" });
    expect(steer.success).toBe(true);
    expect(approve.success).toBe(true);
    expect(kill.success).toBe(true);
  });

  it("ships a daemon chat session whose stream reduces to one finished answer", async () => {
    const { isDaemonChatSession, buildDaemonChatView } = await import("./relayChat");
    const { sessions } = await api.listRelaySessions("mock-token");
    const chat = sessions.find(isDaemonChatSession);
    expect(chat?.sessionId).toBe("mock-relay-chat-1");
    const poll = await api.pollRelayEvents("mock-token", chat!.sessionId, 0);
    const view = buildDaemonChatView(poll.events, [], { ended: poll.ended });
    expect(view.running).toBe(false);
    expect(view.bubbles).toEqual([
      expect.objectContaining({ kind: "assistant", state: "done", text: "Your computer is answering with a local model." }),
    ]);
  });

  it("withholds the opt-in panel-snapshot unless the poll includes it; lastSeq advances either way", async () => {
    const { latestPanelSnapshot } = await import("./companyPanel");
    const plain = await api.pollRelayEvents("mock-token", "mock-relay-chat-1", 0);
    expect(plain.events.some((e) => e.type === "panel-snapshot")).toBe(false);
    const opted = await api.pollRelayEvents("mock-token", "mock-relay-chat-1", 0, { include: ["panel-snapshot"] });
    expect(plain.lastSeq).toBe(opted.lastSeq);
    const snapshot = latestPanelSnapshot(opted.events);
    expect(snapshot?.company.name).toBe("Acme Studio");
    // The founder's seven starter agents (K1–K3), on current models only.
    expect(snapshot?.agents.map((a) => a.role)).toEqual(["ceo", "market-analyst", "content-social", "customer-voice", "finance-tracker", "tech-lead", "release-tracker"]);
    expect(snapshot?.agents.find((a) => a.role === "market-analyst")?.name).toBe("Market Analyst");
    expect(snapshot?.agents.some((a) => /claude-(opus|sonnet|haiku)-4|claude-3/.test(a.model ?? ""))).toBe(false);
    expect(snapshot?.routines.every((r) => typeof r.id === "string" && r.id.startsWith("rt_"))).toBe(true);
  });

  it("ships a finding audit on the daemon chat session (FK-14)", async () => {
    const { newFindingEvents, parseFinding } = await import("./relayChat");
    const poll = await api.pollRelayEvents("mock-token", "mock-relay-chat-1", 0);
    const findings = newFindingEvents(poll.events, 0);
    expect(findings).toHaveLength(1);
    expect(parseFinding(findings[0]!.summary).source).toBe("Market Analyst");
  });
});
