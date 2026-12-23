import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Text: "Text" }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { textMuted: "muted", textPrimary: "primary" } }) }));
vi.mock("./i18n", async original => {
  const real = await original<typeof import("./i18n")>();
  return { ...real, useT: () => real.t, useLocale: () => real.getLocale() };
});
import { RunHostLine } from "../components/RunHostLine";
import type { RunDetail } from "./api";
import { computerAsleepSince } from "./computerAsleep";
import { setLocale, SUPPORTED_LOCALES } from "./i18n";

const startedAt = "2026-12-23T15:00:00.000Z", since = "2026-12-23T15:04:05.678Z";
const asleep = { runId: "r1", stepId: "s1", startedAt, computer: "0123456789ab", since };
const run = (over: object = {}) => ({ id: "r1", status: "RUNNING", executionHost: "unknown", computerAsleep: asleep,
  steps: [{ id: "s0", status: "COMPLETED" }, { id: "s1", status: "RUNNING", startedAt }], ...over }) as unknown as RunDetail;

afterEach(() => setLocale("en", { persist: false }));

describe("a sleeping computer (MOB-05)", () => {
  it("is read only for the one running step of this run", () => {
    expect(computerAsleepSince(run())).toBe(since);
    const other = (over: object) => run({ computerAsleep: { ...asleep, ...over } });
    for (const r of [null, undefined, run({ computerAsleep: undefined }), run({ computerAsleep: "yes" }), run({ computerAsleep: [asleep] }),
      run({ status: "COMPLETED" }), run({ status: "PENDING" }), run({ executionHost: "computer" }), run({ executionHost: "server" }), run({ executionHost: undefined }),
      other({ runId: "r2" }), other({ stepId: "s0" }), other({ startedAt: since }), other({ computer: "0123456789AB" }), other({ computer: 1 }),
      other({ since: "yesterday" }), other({ since: 1 }), other({ since: "2026-12-23" }),
      run({ steps: undefined }), run({ steps: [] }), run({ steps: [{ id: "s1", status: "RUNNING", startedAt }, { id: "s2", status: "RUNNING", startedAt }] })])
      expect(computerAsleepSince(r)).toBeNull();
  });

  const line = (r: RunDetail) => (RunHostLine({ run: r, computerLive: true }) as unknown as { props: { accessibilityLabel: string; children: unknown[] } }).props;
  it.each(SUPPORTED_LOCALES)("%s: the host line says it with the time, on screen and to a screen reader", (locale) => {
    setLocale(locale, { persist: false });
    const time = new Date(since).toLocaleString(locale);
    const props = line(run());
    expect(props.children.join("")).toContain(time);
    expect(props.accessibilityLabel).toContain(time);
    expect(props.accessibilityLabel).not.toContain("{time}");
  });
  it("reads as before without the field", () => {
    expect(line(run({ computerAsleep: undefined })).accessibilityLabel).toBe("Runs on: Unknown (not reported)");
    expect(line(run({ computerAsleep: undefined, executionHost: "server" })).accessibilityLabel).toBe("Runs on: Cloud server");
  });
});
