import { afterAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The iPhone and Watch code that needs no device: each check is built with the real source and run
// on a Mac, and every Swift file is compiled against its own SDK. A machine without Xcode skips.
const root = join(__dirname, "..");
const native = join(root, "native");
const sdk = (name: string) => spawnSync("xcrun", ["--sdk", name, "--show-sdk-path"], { encoding: "utf8" });
const mac = process.platform === "darwin" && sdk("iphoneos").status === 0 && sdk("watchos").status === 0;
const out = mkdtempSync(join(tmpdir(), "swift-host-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));

const swiftc = (args: string[]) => execFileSync("xcrun", ["swiftc", "-parse-as-library", ...args], { stdio: "pipe" });

// Stand-ins for system parts that a Mac does not have.
const HOSTS: Record<string, string[]> = { "check-lock-status": ["home-widget-host/UIKit", "lock-status-host/ActivityKit"],
  "check-phone-key": ["home-widget-host/UIKit"] };
// These two need a group of their own and run in homeWidgetBuild.test.ts.
const ELSEWHERE = ["check-home-widget", "check-home-widget-bridge"];
const CHECKS: Record<string, string[]> = {
  "check-lock-status": ["lock-status/LockStatus.swift", "lock-status/LockBridge.swift"],
  "check-phone-key": ["phone-key/PhoneKey.swift", "phone-key/InstallationInput.swift", "../scripts/phone-key-host/SecureEnclave.swift"],
  "check-share-draft": ["share/DraftBox.swift"],
  "check-share": ["share/SharePreview.swift"],
  "check-shortcut": ["shortcuts/PendingCount.swift"],
  "check-watch-decision": ["watch-status/WatchDecision.swift"],
  "check-watch-link": ["watch-status/WatchDecision.swift", "watch-status/WatchLink.swift"],
  "check-watch-status": ["watch-status/WatchCounts.swift"],
};

it("names every check in scripts", () => {
  const files = readdirSync(join(root, "scripts")).filter(f => f.endsWith(".swift")).map(f => f.slice(0, -6));
  expect(files.sort()).toEqual([...Object.keys(CHECKS), ...ELSEWHERE].sort());
});

describe.skipIf(!mac)("Swift on a Mac", () => {
  it.each(Object.entries(CHECKS))("%s", (name, sources) => {
    const program = join(out, name);
    const parts = (HOSTS[name] ?? []).map(file => {
      const part = file.split("/")[1];
      swiftc(["-emit-library", "-static", "-emit-module", "-module-name", part, join(root, "scripts", file + ".swift"),
        "-emit-module-path", join(out, part + ".swiftmodule"), "-o", join(out, `lib${part}.a`)]);
      return "-l" + part;
    });
    swiftc([...(parts.length ? ["-I", out, "-L", out, ...parts] : []), ...sources.map(f => join(native, f)), join(root, "scripts", name + ".swift"), "-o", program]);
    // A failed precondition ends the program with a signal, which throws here.
    execFileSync(program, { stdio: "pipe" });
  }, 120_000);

  it.each([
    ["the app", "iphoneos", "arm64-apple-ios17.0", ["phone-key/PhoneKey.swift", "phone-key/InstallationKey.swift", "phone-key/InstallationInput.swift",
      "watch-status/WatchCounts.swift", "watch-status/WatchBridge.swift", "lock-status/LockStatus.swift", "lock-status/LockBridge.swift",
      "shortcuts/PendingCount.swift", "shortcuts/ApprovalShortcut.swift", "share/DraftBox.swift", "share/ShareBridge.swift",
      "home-widget/WidgetStore.swift", "home-widget/WidgetBridge.swift"]],
    ["the home screen widget", "iphoneos", "arm64-apple-ios17.0", ["home-widget/WidgetStore.swift", "home-widget/HomeWidget.swift"]],
    ["the lock screen", "iphoneos", "arm64-apple-ios17.0", ["lock-status/LockStatus.swift", "lock-status/LockWidget.swift"]],
    ["the share sheet", "iphoneos", "arm64-apple-ios17.0", ["share/SharePreview.swift", "share/DraftBox.swift", "share/ShareViewController.swift"]],
    ["the Watch app", "watchos", "arm64-apple-watchos10.0", ["watch-status/WatchCounts.swift", "watch-status/WatchStatusApp.swift", "watch-status/WatchDecision.swift", "watch-status/WatchLink.swift"]],
  ])("compiles %s", (_, name, target, sources) => {
    swiftc(["-typecheck", "-sdk", sdk(name).stdout.trim(), "-target", target, ...sources.map(f => join(native, f))]);
  }, 120_000);
});
