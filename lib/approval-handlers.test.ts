import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";

/** A yes asks the server for the card first (404 on an older server); the decision goes out after that. */
const opening = () => new Promise((done) => setTimeout(done, 0));

const targets = [["mobile approvals", "app/(tabs)/approvals.tsx", "mobile", "queue"], ["mobile dashboard", "app/(tabs)/index.tsx", "mobile", "dashboard"]] as const;
for (const [name, relative, surface, screen] of targets) {
  describe(name + " actual source decision handler", () => {
    let h: ReturnType<typeof screenHarness>;
    beforeEach(async () => { h = screenHarness(resolve(process.cwd(), relative), surface, screen); await h.mount(); });
    it("removes the committed approval but reports handoff failure without success feedback or retry", async () => {
      h.response = { success: true, decision: "APPROVED", claimFailed: true, error: "not frozen" };
      await h.decide();
      expect(h.rows()).toHaveLength(0); expect(h.postCount()).toBe(1);
      expect(h.feedback).not.toContain("success"); expect(h.feedback).toContain("error");
      expect(h.text()).toContain("handoff"); expect(h.text()).toContain("not frozen");
      // The sentence first, the server's own text introduced and below it.
      expect(h.text()).toMatch(/handoff[^]*The server’s message:[^]*not frozen/);
    });
    it("says of an incomplete takeover that the decision is saved, and to look before starting again", async () => {
      h.response = { success: true, decision: "APPROVED", claimFailed: true, error: "not frozen", code: "HANDOFF_INCOMPLETE", errorReason: { code: "HANDOFF_INCOMPLETE", params: {} } };
      await h.decide();
      expect(h.postCount()).toBe(1); expect(h.feedback).not.toContain("success");
      expect(h.text()).toMatch(/Your decision was saved, but the takeover was not completed\. Look at the state of the run before you start it again\.[^]*not frozen/);
    });
    it.each(["APPROVED", "REJECTED"])("retains ordinary %s behavior", async decision => {
      h.response = { success: true, decision }; await h.decide(decision);
      expect(h.rows()).toHaveLength(0); expect(h.postCount()).toBe(1); expect(h.text()).not.toContain("takeover was not completed");
    });
    it.each(["APPROVED", "REJECTED", "claimFailed"])("ignores a stale pending row after %s and keeps other approvals", async outcome => {
      const decision = outcome === "REJECTED" ? outcome : "APPROVED";
      h.response = { success: true, decision, claimFailed: outcome === "claimFailed" };
      await h.decide(decision);
      h.render();
      expect(h.card()).toBeUndefined();
      const other = { ...h.row, id: "another" };
      h.approvalList = [{ ...h.row }, other];
      await h.polls[0]();
      h.render();
      expect(h.card()).toBeUndefined();
      const first = h.row;
      h.row = other;
      expect(h.card()).toBeDefined();
      h.row = first;
      h.session.generation++;
      h.render();
      await h.polls[0]();
      h.render();
      expect(h.card()).toBeDefined();
    });

    it("requires a fresh card after background and rejects the old confirmation", async () => {
      const confirm = h.decide("APPROVED", true);
      h.appState("background");
      h.appState("active");
      h.render();
      expect(h.card()).toBeUndefined();
      await h.polls[0]();
      h.render();
      await confirm();
      expect(h.postCount()).toBe(0);
      await h.decide();
      expect(h.postCount()).toBe(1);
    });

    it("reads again after conflict and never revives a closed card on reconnect", async () => {
      const before = h.reads;
      h.approvalError = { status: 0 };
      h.reject = { status: 409, message: "Approval already decided" };
      await h.decide();
      expect(h.reads).toBeGreaterThan(before);
      h.approvalError = null;
      await h.polls[0]();
      h.render();
      expect(h.card()).toBeUndefined();
      expect(h.feedback).not.toContain("success");
    });

    it("retires a delivered decision after blur without stale feedback", async () => {
      let finish!: (value: unknown) => void;
      h.pending = new Promise(resolve => { finish = resolve; });
      const pending = h.decide(); await opening();
      h.blur();
      h.feedback = [];
      finish({ success: true, decision: "APPROVED" });
      await pending;
      h.render();
      expect(h.feedback).toEqual([]);
      expect(h.card()).toBeUndefined();
    });

    if (screen === "queue") it("keeps the next page reachable after deciding the last visible row", async () => {
      h.nextCursor = "page-two";
      await h.polls[0]();
      h.render();
      await h.decide();
      h.render();
      h.row = { ...h.row, id: "next" };
      h.nextCursor = null;
      h.loadMore();
      await vi.waitFor(() => {
        h.render();
        expect(h.card()).toBeDefined();
      });
    });

    it("a second in-flight action and a repeated committed action never re-POST", async () => {
      let finish!: (x: unknown) => void; h.pending = new Promise(resolve => { finish = resolve; });
      const first = h.decide(); const second = h.decide(); await opening();
      expect(h.postCount()).toBe(1);
      finish({ success: true, decision: "APPROVED", claimFailed: true, error: "not frozen" });
      await Promise.all([first, second]); await h.decide(); expect(h.postCount()).toBe(1);
    });
    it("says a takeover could not start also when the list was read again before the answer", async () => {
      let finish!: (x: unknown) => void; h.pending = new Promise(resolve => { finish = resolve; });
      const action = h.decide(); await opening();
      h.row = { ...h.row, id: "next" }; await h.polls[0](); h.render();
      h.alerts = [];
      finish({ success: true, decision: "APPROVED", claimFailed: true, error: "not frozen" }); await action;
      expect(h.alerts).toHaveLength(1);
      expect(String(h.alerts[0])).toContain("approvals.handoff");
    });
    it.each(["unmounted", "new session"])("late result from %s cannot mutate state or give feedback", async scenario => {
      let finish!: (x: unknown) => void; h.pending = new Promise(resolve => { finish = resolve; });
      const action = h.decide(); await opening();
      if (scenario === "unmounted") h.unmount(); else { h.session.revision++; h.session.generation++; }
      h.calls = []; h.feedback = []; h.alerts = [];
      finish({ success: true, decision: "APPROVED", claimFailed: true, error: "not frozen" }); await action;
      expect(h.calls).toEqual([]); expect(h.feedback).toEqual([]); expect(h.alerts).toEqual([]);
    });
    it("validation failure keeps pending row, reports failure, and does not retry automatically", async () => {
      h.reject = new Error("Validation error"); await h.decide();
      expect(h.rows()).toHaveLength(1); expect(h.postCount()).toBe(1);
      expect(h.feedback).not.toContain("success"); expect(h.text()).toContain("Validation error");
    });
    it("malformed successful outcome is never treated as success", async () => {
      h.response = { success: true, decision: "APPROVED", claimFailed: "true" }; await h.decide();
      expect(h.rows()).toHaveLength(1); expect(h.feedback).not.toContain("success"); expect(h.postCount()).toBe(1);
    });
  });
}

describe("one approval across both mobile screens", () => {
  async function pair() {
    const home = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
    const queue = screenHarness(resolve(process.cwd(), "app/(tabs)/approvals.tsx"), "mobile", "queue");
    queue.session = home.session;
    await home.mount();
    await queue.mount();
    return { home, queue };
  }

  it.each(["approved", "handoff failure", "unmounted"])("retires the same card and an open dialog after %s", async scenario => {
    const { home, queue } = await pair();
    const confirm = queue.decide("REJECTED", true);
    let finish!: (value: unknown) => void;
    home.pending = new Promise(resolve => { finish = resolve; });
    const pending = home.decide(); await opening();
    if (scenario === "unmounted") home.unmount();
    finish({ success: true, decision: "APPROVED", claimFailed: scenario === "handoff failure" });
    await pending;
    await confirm();
    expect(queue.postCount()).toBe(0);
    queue.render();
    expect(queue.card()).toBeUndefined();
    await queue.polls[0]();
    queue.render();
    expect(queue.card()).toBeUndefined();
    expect(queue.feedback).toEqual([]);
  });

  it.each(["Approval already decided", "Approval was just decided by another admin", "Approval expired"])(
    "retires both cards even after blur and stale readback: %s", async message => {
      const { home, queue } = await pair();
      const confirm = queue.decide("REJECTED", true);
      home.reject = { status: 409, message };
      const pending = home.decide(); await opening();
      home.blur();
      await pending;
      await confirm();
      expect(queue.postCount()).toBe(0);
      for (const h of [home, queue]) {
        await h.polls[0]();
        h.render();
        expect(h.card()).toBeUndefined();
      }
    },
  );

  it("holds a single request across screens, releasing the other screen on failure", async () => {
    const { home, queue } = await pair();
    let fail!: (error: Error) => void;
    queue.pending = new Promise((_, reject) => { fail = reject; });
    const pending = queue.decide(); await opening();
    queue.blur();
    await home.decide();
    const during = home.postCount();
    fail(new Error("synthetic failure"));
    await pending;
    expect(during).toBe(0);
    await home.decide();
    expect(home.postCount()).toBe(1);
    queue.render();
    expect(queue.card()).toBeUndefined();
  });
});
