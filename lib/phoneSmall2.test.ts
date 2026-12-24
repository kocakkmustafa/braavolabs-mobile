import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { I18nManager } from "react-native";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));

import { iconMirrorStyle } from "./iconDirection";
import { directionWaits, layoutIsRtl } from "./layoutDirection";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
function sources(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) return sources(rel);
    return /\.tsx$/.test(name) ? [rel] : [];
  });
}

// (a) Which way a glyph points on screen = the name the caller picks, turned once by Icon in right-to-left.
const pointsLeft = (name: string, rtl: boolean) => {
  const base = /left|back/.test(name);
  return iconMirrorStyle(name, rtl) ? !base : base;
};

describe("arrows turn once, in Icon only", () => {
  it("back points left in left-to-right and right in right-to-left; forward the other way", () => {
    expect([pointsLeft("chevron_left", false), pointsLeft("chevron_left", true)]).toEqual([true, false]);
    expect([pointsLeft("chevron_right", false), pointsLeft("chevron_right", true)]).toEqual([false, true]);
    expect([pointsLeft("arrow_back", false), pointsLeft("arrow-back", true)]).toEqual([true, false]);
    expect([pointsLeft("arrow_forward", false), pointsLeft("arrow_forward", true)]).toEqual([false, true]);
  });

  it("the back button always asks for the left chevron", () => {
    const source = read("components/BackButton.tsx");
    expect(source).toContain('<Icon name="chevron_left"');
    expect(source).not.toMatch(/I18nManager|chevron_right/);
  });

  it("no caller picks a turned glyph by direction itself", () => {
    const offenders = [...sources("app"), ...sources("components")]
      .filter((file) => file !== join("components", "Icon.tsx"))
      .filter((file) => {
        const text = read(file);
        // An Icon (or iconLeft/iconRight prop) whose name depends on isRTL / a direction flag.
        return /(?:<Icon[^>]*name=\{[^}]*(?:isRTL|rtl)[^}]*\}|icon(?:Left|Right)=\{[^}]*(?:isRTL|rtl)[^}]*\})/i.test(text);
      });
    expect(offenders).toEqual([]);
  });

  it("every direct caller passes one fixed name for the directional glyphs", () => {
    for (const file of ["components/MoreRow.tsx", "app/settings/index.tsx", "components/CompanyRow.tsx", "components/PipelineRow.tsx", "app/(tabs)/more.tsx"]) {
      const text = read(file);
      expect(text, file).not.toMatch(/chevron_left/);
      expect(text, file).toContain('name="chevron_right"');
    }
  });
});

// (b) English left over in the four languages.
const dictionary = (name: string) => {
  const source = read("lib/i18n.ts");
  const start = source.indexOf(`const ${name}: Dict = {`);
  const block = source.slice(start, source.indexOf("\n};", start));
  const out = new Map<string, string>();
  for (const line of block.split("\n")) {
    const hit = line.match(/^\s*"([^"]+)":\s*("(?:[^"\\]|\\.)*"),?\s*$/);
    if (hit) out.set(hit[1], JSON.parse(hit[2]));
  }
  return out;
};
const EMERGENCY = ["Stop", "StopBody", "ConfirmTitle", "ConfirmBody", "None", "Done", "Partial", "Failed", "Remaining", "Truncated"].map((k) => `settings.emergency${k}`);
// Same text as English on purpose (loan words, names, numbers) or still to be translated by the owner of the feature
// (valar.*, now.*, drawer.*). This list may only shrink: a new English line in a language fails below.
const SAME_AS_ENGLISH = new Set([
  "auth.email", "report.reason.spam", "settings.plan", "more.companion", "job.manual", "job.stateManual", "drawer.chat", "approvals.details.reversible",
  "settings.versionStamp", "relayChat.counter", "relayChat.chatBadge", "relayPanel.status.error", "primitive.governance", "tab.workflows",
  "settings.appearance.system", "providerKeys.team", "workflows.pipelines", "companies.workflows", "more.analytics", "drawer.code",
  "companyDetail.actorSystem", "workflowDetail.fallbackTitle", "companion.title", "relayPanel.org", "primitive.acquisition", "settings.notifications",
  "notifications.title", "cost.budget", "companies.agentCount", "companyDetail.agentCount", "companyDetail.agents", "companyDetail.agentFallback",
  "analytics.agents", "plans.viaPlayStore", "relayPanel.routines",
  // The German word is "Computer" too (ONY-15).
  "sealed.computer",
  // to translate (not part of this change)
  "approvals.awaitingDecision", "relayPanel.noRole", "valar.name", "valar.greeting", "valar.suggest1", "valar.suggest2", "valar.suggest3", "valar.suggestA11y",
  "now.title", "now.openA11y", "now.closeA11y", "now.approval", "now.error", "now.working", "now.empty", "now.loadFailed", "now.untitled", "now.more",
  "drawer.search", "drawer.searchEmpty", "drawer.tabChat", "drawer.tabCompany", "drawer.tabCode", "drawer.group.today", "drawer.group.yesterday",
  "drawer.group.week", "drawer.group.older", "drawer.untitledChat",
]);

describe("no English left over in Spanish, German, French and Arabic", () => {
  const en = dictionary("EN");
  for (const [locale, name] of [["es-419", "ES"], ["de", "DE"], ["fr", "FR"], ["ar", "AR"]] as const) {
    const dict = dictionary(name);
    it(`${locale}: the stop-everything card is translated`, () => {
      for (const key of EMERGENCY) {
        expect(dict.get(key), `${locale} ${key}`).toBeTruthy();
        expect(dict.get(key), `${locale} ${key}`).not.toBe(en.get(key));
      }
      for (const key of ["settings.emergencyDone", "settings.emergencyPartial", "settings.emergencyRemaining"]) {
        expect([...dict.get(key)!.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()).toEqual([...en.get(key)!.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());
      }
    });
    it(`${locale}: every line equal to English is on the known list`, () => {
      const same = [...dict].filter(([key, value]) => en.get(key) === value && /[A-Za-z]{3}/.test(value)).map(([key]) => key);
      expect(same.filter((key) => !SAME_AS_ENGLISH.has(key))).toEqual([]);
    });
  }
});

// (c) The drawer follows the language at once on Android, and keeps the start layout on iOS.
describe("drawer direction", () => {
  it("Android: follows the language, also after a change without a restart", () => {
    expect([layoutIsRtl("en", "android", false), layoutIsRtl("ar", "android", false)]).toEqual([false, true]);
    // Started in Arabic on an English phone, then English chosen: the start value is old.
    expect([layoutIsRtl("en", "android", true, "en_US"), layoutIsRtl("ar", "android", true, "en_US")]).toEqual([false, true]);
  });
  it.each(["iw_IL", "he_IL", "fa_IR", "ur_PK", "ar_EG", "pa_PK_#Arab", "az__#Arab", "ar_EG_#u-nu-latn", "fa_IR_#u-nu-latn", "uz_AF_#Arab-u-nu-latn", "mzn_IR", "lrc_IR"])("Android: a right-to-left device (%s) stays right to left in every app language", (device) => {
    for (const locale of ["en", "tr", "ar"] as const) expect(layoutIsRtl(locale, "android", true, device), locale).toBe(true);
  });
  it.each(["en_US", "tr_TR", "pa_IN", "zh_CN_#Hans", "ks_IN_#Deva", "en_US_#u-nu-arab", "", undefined])("Android: another device (%s) follows the app language", (device) => {
    expect([layoutIsRtl("en", "android", true, device), layoutIsRtl("ar", "android", false, device)]).toEqual([false, true]);
  });
  it("Android: the device language is read from the native constants", () => {
    const manager = I18nManager as unknown as { getConstants?: () => unknown };
    manager.getConstants = () => ({ localeIdentifier: "iw_IL" });
    try { expect(layoutIsRtl("en", "android")).toBe(true); } finally { delete manager.getConstants; }
  });
  it("iOS: the layout stays as started until the next start", () => {
    expect([layoutIsRtl("ar", "ios", false), layoutIsRtl("en", "ios", true)]).toEqual([false, true]);
  });
  it("the note to start the app again: only while the start and the chosen language differ", () => {
    expect([directionWaits("ar", "ios", false), directionWaits("ar", "ios", true), directionWaits("en", "ios", false), directionWaits("en", "ios", true)])
      .toEqual([true, false, false, true]);
    const manager = I18nManager as unknown as { getConstants?: () => unknown };
    manager.getConstants = () => ({ localeIdentifier: "iw_IL" });
    // A right-to-left phone started right to left: nothing waits, whatever language the app speaks.
    try { expect([directionWaits("en", "android", true), directionWaits("ar", "android", true)]).toEqual([false, false]); } finally { delete manager.getConstants; }
    expect([directionWaits("en", "android", true), directionWaits("ar", "android", false)]).toEqual([true, true]);
  });
  it("DrawerHost reads it at drawing time through the language hook", () => {
    const source = read("components/DrawerHost.tsx");
    expect(source).toContain("layoutIsRtl(useLocale())");
    expect(source).not.toMatch(/=\s*I18nManager\.isRTL/);
  });
});
