import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({ Alert: { alert: mocks.alert } }));
vi.mock("./i18n", () => ({ t: (k: string) => k }));
import { OfflineBlockedError, setOfflineModeAccessor } from "./api";
import { withOfflineFallback } from "./offlineFallback";

beforeEach(() => { mocks.alert.mockReset(); setOfflineModeAccessor(() => true); });

describe("explicit action permission", () => {
  it.each(["cancel", "dismiss"])("%s sends no retry", async (choice) => {
    mocks.alert.mockImplementation((_title, _message, buttons, options) => {
      if (choice === "cancel") buttons[0].onPress(); else options.onDismiss();
    });
    const action = vi.fn().mockRejectedValue(new OfflineBlockedError("/pipelines/p1/run"));
    expect(await withOfflineFallback(action)).toEqual({ ran: false });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("confirmation grants exactly one action retry", async () => {
    mocks.alert.mockImplementation((_title, _message, buttons) => buttons[1].onPress());
    const action = vi.fn().mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p1/run")).mockResolvedValueOnce("sent");
    expect(await withOfflineFallback(action)).toEqual({ ran: true, result: "sent" });
    expect(action.mock.calls).toEqual([[], [{ forceCloud: true }]]);
  });

  it("does not prompt for unrelated errors or silently retry a failed approved action", async () => {
    const other = new Error("synthetic failure");
    await expect(withOfflineFallback(vi.fn().mockRejectedValue(other))).rejects.toBe(other);
    expect(mocks.alert).not.toHaveBeenCalled();
    mocks.alert.mockImplementation((_title, _message, buttons) => buttons[1].onPress());
    const action = vi.fn().mockRejectedValueOnce(new OfflineBlockedError("/runs/r1/steer")).mockRejectedValueOnce(other);
    await expect(withOfflineFallback(action)).rejects.toBe(other);
    expect(action).toHaveBeenCalledTimes(2);
    expect(mocks.alert).toHaveBeenCalledTimes(1);
  });
});
