import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createTimeZoneSync } from "./phoneTimeZone";

function phone(prefs: { timeZone?: string | null }) {
  const at = { owner: { token: "session-a" as string | null, generation: 1 }, zone: "Europe/Istanbul" as string | undefined };
  const read = vi.fn(async () => prefs);
  const write = vi.fn(async (_: string, next: { timeZone: string }) => { prefs.timeZone = next.timeZone; });
  return { at, read, write, sync: createTimeZoneSync({ owner: () => at.owner, read, write, zone: () => at.zone }) };
}

// OTO-02, section 11: without a zone on the server no reminder is sent.
describe("the time zone for the daily reminder", () => {
  it("is told once at sign-in, again when it changes and again for the next sign-in", async () => {
    const p = phone({ timeZone: null });
    await p.sync(); await p.sync();
    expect(p.write.mock.calls).toEqual([["session-a", { timeZone: "Europe/Istanbul" }]]);
    expect(p.read).toHaveBeenCalledTimes(1);
    p.at.zone = "Asia/Tokyo";
    await p.sync();
    expect(p.write).toHaveBeenLastCalledWith("session-a", { timeZone: "Asia/Tokyo" });
    p.at.owner = { token: "session-b", generation: 2 };
    await p.sync();
    expect(p.read).toHaveBeenLastCalledWith("session-b");
    expect(p.write).toHaveBeenCalledTimes(2); // the server already has it
  });

  it("sends nothing to a server without the reminder, without a sign-in or without a zone", async () => {
    const old = phone({});
    await old.sync(); await old.sync();
    expect(old.read).toHaveBeenCalledTimes(1);
    expect(old.write).not.toHaveBeenCalled();
    const out = phone({ timeZone: null });
    out.at.owner = { token: null, generation: 1 };
    await out.sync();
    out.at.owner = { token: "session-a", generation: 1 }; out.at.zone = undefined;
    await out.sync();
    expect(out.read).not.toHaveBeenCalled();
  });

  it("writes nothing for a sign-in that ended while it read, and tries again after a failure", async () => {
    const p = phone({ timeZone: null });
    p.read.mockImplementationOnce(async () => { p.at.owner = { token: "session-b", generation: 2 }; return { timeZone: null }; });
    await p.sync();
    expect(p.write).not.toHaveBeenCalled();
    p.read.mockRejectedValueOnce(new Error("offline"));
    await p.sync();
    expect(p.write).not.toHaveBeenCalled();
    await p.sync();
    expect(p.write).toHaveBeenCalledWith("session-b", { timeZone: "Europe/Istanbul" });
  });

  it("the setting is drawn only when the server names it", () => {
    const page = readFileSync("app/settings/notifications.tsx", "utf8");
    expect(page).toContain('typeof prefs.approvalReminders === "boolean" && (');
    expect(page.match(/prefs\.approvalReminders/g)).toHaveLength(2);
  });
});
