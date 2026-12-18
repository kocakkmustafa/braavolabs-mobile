import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, setApiRefreshHook, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import { withOfflineFallback } from "./offlineFallback";
import { screenHarness } from "./approval-handler-harness";

const cloud = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({ Alert: { alert: cloud } }));
vi.mock("./i18n", () => ({ t: (key: string) => key }));

const ok = (decision: string) => ({ ok: true, status: 200, json: async () => ({ success: true, decision }) });
const unauthorized = { ok: false, status: 401, json: async () => ({}) };
const send = vi.fn();

for (const screen of ["queue", "dashboard"] as const) {
  describe(screen + " decision lifetime", () => {
    let h: ReturnType<typeof screenHarness>;
    beforeEach(async () => {
      vi.stubGlobal("fetch", send.mockReset());
      cloud.mockReset();
      const path = screen === "queue" ? "approvals" : "index";
      h = screenHarness(resolve(process.cwd(), "app/(tabs)/" + path + ".tsx"), "mobile", screen);
      h.decideApi = api.decideApproval;
      h.withOfflineFallback = withOfflineFallback;
      setAuthSessionAccessor(() => ({ ...h.session }));
      await h.mount();
    });
    afterEach(() => {
      setOfflineModeAccessor(null);
      setAuthSessionAccessor(null);
      setApiRefreshHook(null);
      vi.unstubAllGlobals();
    });

    const poll = async (rows: unknown[]) => {
      h.approvalList = rows;
      await h.polls[0]();
      h.render();
    };
    const change = async (kind: string) => {
      if (kind === "blur") h.blur?.(); // Already back by the time the operation resumes.
      if (kind === "unmount") h.unmount();
      if (kind === "account") { h.session.generation++; h.session.userId = "other"; }
      if (kind === "removed") await poll([]);
      if (kind === "removal before render") { h.approvalList = []; await h.polls[0](); }
      if (kind === "reappeared") { await poll([]); await poll([h.row]); }
      if (kind === "expired") await poll([{ ...h.row, status: "EXPIRED" }]);
      if (kind === "changed") await poll([{ ...h.row, amountUsd: 123 }]);
      if (kind === "same") await poll([{ ...h.row }]);
      if (kind === "withdrawn") h.aiConsentAt = null;
      if (kind === "renewed") h.aiConsentAt = "renewed";
    };

    it.each(["blur", "removed", "changed", "expired", "account", "reappeared", "same"])("checks the original confirmation after %s", async kind => {
      const confirm = h.decide("REJECTED", true);
      await change(kind);
      send.mockResolvedValue(ok("REJECTED"));
      await confirm();
      expect(send).toHaveBeenCalledTimes(kind === "same" ? 1 : 0);
    });

    it.each(["blur", "unmount", "removed", "account", "changed", "same"])("rechecks the cloud confirmation after %s", async kind => {
      setOfflineModeAccessor(() => true);
      const pending = h.decide();
      await vi.waitFor(() => expect(cloud).toHaveBeenCalledOnce());
      await change(kind);
      send.mockResolvedValue(ok("APPROVED"));
      cloud.mock.calls[0][2][1].onPress();
      await pending;
      expect(send).toHaveBeenCalledTimes(kind === "same" ? 1 : 0);
      expect(h.feedback).not.toContain("error");
    });

    it.each(["blur", "unmount", "removed", "removal before render", "reappeared", "expired", "account", "changed", "same"])("rechecks before replaying a decision after %s", async kind => {
      send.mockResolvedValueOnce(unauthorized).mockResolvedValue(ok("APPROVED"));
      setApiRefreshHook(async () => {
        await change(kind);
        h.feedback = []; // Ignore the queue's independent notification for a reappearing card.
        h.session.token = "rotated";
        return "rotated";
      });
      await h.decide();
      expect(h.session.token).toBe("rotated");
      expect(send).toHaveBeenCalledTimes(kind === "same" ? 2 : 1);
      if (kind === "same") expect(send.mock.calls[1][1].headers.Authorization).toBe("Bearer rotated");
      else expect(h.feedback).toEqual([]);
    });

    it.each([0, 401, 403, 503])("handles a list %s while a cloud prompt is open", async status => {
      setOfflineModeAccessor(() => true);
      const pending = h.decide();
      await vi.waitFor(() => expect(cloud).toHaveBeenCalledOnce());
      h.approvalError = { status };
      await h.polls[0]();
      h.render();
      const available = !!(h.card()?.props.onDecide ?? h.card()?.props.onApprove);
      h.approvalError = null;
      await poll([h.row]);
      send.mockResolvedValue(ok("APPROVED"));
      cloud.mock.calls[0][2][1].onPress();
      await pending;
      expect(send).toHaveBeenCalledTimes(0);
      expect(available).toBe(false);
      expect(h.card()).toBeDefined();
    });

    it("does not carry a reported expiry into another account", async () => {
      h.decisionQueueV2 = true;
      h.render();
      send.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Approval expired" }) });
      await h.decide();
      h.render();
      const canDecide = () => !!(h.card().props.onDecide ?? h.card().props.onApprove);
      expect(canDecide()).toBe(false);
      await change("account");
      h.render();
      await poll([h.row]);
      expect(canDecide()).toBe(true);
    });

    it("does not offer another account's card while waiting for the first poll", async () => {
      await change("account");
      h.render();
      expect(h.card()).toBeUndefined();
      await poll([h.row]);
      expect(h.card()).toBeDefined();
    });

    it("retires a dialog when its card leaves the selected bucket or home selection", async () => {
      const confirm = h.decide("APPROVED", true);
      if (screen === "queue") {
        h.bucket("working");
        h.render();
        h.bucket("needs_approval");
        h.render();
      } else {
        await poll([...["a", "b", "c"].map(id => ({ ...h.row, id })), h.row]);
      }
      await confirm();
      expect(send).not.toHaveBeenCalled();
    });

    it("keeps a valid confirmation when a different approval changes", async () => {
      const confirm = h.decide("APPROVED", true);
      await poll([{ ...h.row, id: "other" }, { ...h.row }]);
      send.mockResolvedValue(ok("APPROVED"));
      await confirm();
      expect(send).toHaveBeenCalledOnce();
    });

    if (screen === "queue") {
      it("uses the newer row when a later page reports expiry", async () => {
        h.nextCursor = "next";
        await poll([h.row]);
        h.approvalList = [{ ...h.row, status: "EXPIRED" }];
        h.nextCursor = null;
        h.loadMore();
        await vi.waitFor(() => {
          h.render();
          expect(h.card().props.approval.status).toBe("EXPIRED");
        });
      });

      it("does not carry a pending submission into a new account", async () => {
        setOfflineModeAccessor(() => true);
        const pending = h.decide();
        await vi.waitFor(() => expect(cloud).toHaveBeenCalledOnce());
        await change("account");
        h.render();
        await poll([h.row]);
        cloud.mock.calls[0][2][1].onPress();
        await pending;
        h.render();
        expect(send).not.toHaveBeenCalled();
        expect(h.card().props.disabled).toBe(false);
      });

      it.each(["withdrawn", "renewed", "changed", "same"])("rechecks an INPUT answer after %s during refresh", async kind => {
        h.row = { ...h.row, type: "INPUT" };
        await poll([h.row]);
        send.mockResolvedValueOnce(unauthorized).mockResolvedValue(ok("APPROVED"));
        setApiRefreshHook(async () => {
          await change(kind);
          h.session.token = "rotated";
          return "rotated";
        });
        h.card().props.onAnswer(" synthetic answer ");
        await vi.waitFor(() => expect(h.session.token).toBe("rotated"));
        expect(send).toHaveBeenCalledTimes(kind === "same" ? 2 : 1);
        expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ decision: "APPROVED", note: "synthetic answer" });
      });
    }
  });
}
