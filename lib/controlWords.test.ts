import { describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, Platform: { OS: "ios" }, NativeModules: {} }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
import { askedAbout, controlLine, controlTitle, externalControl } from "./controlWords";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";

const say = (key: string) => key;
const row = (description: string | null, type = "EXTERNAL_CONTROL") => ({ type, description });

describe("the approval of an outside control in words", () => {
  it("is a question with the platform; the target is exact and without the run", () => {
    for (const action of ["PAUSE", "RESUME", "RETRY", "STOP"]) expect(controlTitle(row(`${action} MAKE · conn-1 · 7 · r1`), say)).toBe(`approvals.control.${action} · Make`);
    expect(controlLine(row("PAUSE N8N · conn-1 · wf-7 · r1"), say)).toBe("approvals.control.PAUSE · n8n · conn-1 · wf-7");
    expect(controlLine(row("TRIGGER N8N webhook abc"), say)).toBe("approvals.control.TRIGGER_WEBHOOK · n8n · abc");
    expect(controlLine(row('TRIGGER ZAPIER automation "Weekly"'), say)).toBe('approvals.control.TRIGGER · Zapier · "Weekly"');
  });
  it("a name that somebody gave is told apart by the ids behind it", () => {
    const named = (connectionId: unknown, targetId?: unknown) => externalControl({ ...row('TRIGGER MAKE automation "My Make"'), details: { dataTransferStructured: { kind: "external_control", connectionId, targetId } } })?.target;
    expect(named("c1", "9")).toBe('"My Make" · c1 · 9');
    expect(named("c2", "9")).not.toBe(named("c1", "9"));
    expect(named("c1")).toBe('"My Make" · c1');
    expect(named(7, null)).toBe('"My Make"');
    for (const details of [null, 5, "x", {}, { dataTransferStructured: null }]) expect(externalControl({ ...row('PAUSE MAKE automation "A"'), details })?.target).toBe('"A"');
  });
  it("leaves every other approval and every unknown form as it is", () => {
    for (const other of [row("PAUSE N8N · c · 7 · r1", "SPEND"), row("WIPE N8N · c · 7 · r1"), row("PAUSE OTHER · c · 7 · r1"), row("PAUSE N8N · c"), row(null)]) {
      expect(externalControl(other)).toBeNull();
      expect(controlTitle(other, say)).toBeNull();
      expect(askedAbout(other, "fallback", say)).toBe(other.description ?? "fallback");
    }
    expect(askedAbout(undefined, "fallback", say)).toBe("fallback");
  });
  it("the words differ in every language, and none is a key", () => {
    try {
      for (const locale of SUPPORTED_LOCALES) {
        setLocale(locale);
        const said = ["PAUSE", "RESUME", "RETRY", "STOP", "TRIGGER", "TRIGGER_WEBHOOK"].map(a => t(`approvals.control.${a}` as "approvals.control.PAUSE"));
        expect(new Set(said).size, locale).toBe(6);
        for (const text of [...said, t("approvals.err.seat")]) expect(text, locale).not.toMatch(/^approvals\./);
      }
    } finally { setLocale("en"); }
  });
});
