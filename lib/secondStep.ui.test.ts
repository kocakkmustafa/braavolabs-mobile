import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real sign-in screen in its real frame, with the real api client, store and texts. The server is synthetic. This is
// not a device test: keyboard, code suggestion and screen reader need a real phone.
const ui = vi.hoisted(() => ({ os: "ios", path: "/login", replace: vi.fn(), said: [] as string[], back: new Set<() => boolean>() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator"].map(n => [n, n])),
  Platform: { get OS() { return ui.os; }, select: (o: any) => o[ui.os] }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  StyleSheet: { absoluteFill: {}, create: (s: unknown) => s }, Alert: { alert: () => {} }, Keyboard: { isVisible: () => false },
  AccessibilityInfo: { announceForAccessibility: (m: string) => ui.said.push(m), isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: (_: string, run: () => boolean) => { ui.back.add(run); return { remove: () => { ui.back.delete(run); } }; } },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => ({ Link: "Link", usePathname: () => ui.path, useRouter: () => ({ replace: ui.replace }), useNavigationContainerRef: () => ({ current: null }) }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useRevealAboveKeyboard", () => ({ useRevealAboveKeyboard: () => ({ scroll: {}, section: {} }) }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/HelmetLogo", () => ({ HelmetLogo: () => null }));
vi.mock("../components/OAuthButtonRow", () => ({ OAuthButtonRow: () => null }));
vi.mock("../components/AiDisclosureLink", () => ({ AiDisclosureLink: () => null }));
vi.mock("../components/AccountDeletionNotice", () => ({ AccountDeletionNotice: () => null }));

import LoginScreen from "../app/(auth)/login";
import { recoveryCode, sixDigits } from "../components/SecondStep";
import { SignInFrame } from "../components/SignInFrame";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
const session = () => ({ token: randomUUID(), refreshToken: randomUUID(), user: { id: "u1", email: "u@example.invalid", name: "U" }, tenant: { id: "t1" } });
let next: unknown[];
let sent: { path: string; body: any }[];
let screen: ReturnType<typeof mountScreen>;
const focus = vi.fn();

const field = () => screen.all().find(n => n.type === "TextInput" && [t("secondStep.code"), t("secondStep.recoveryCode")].includes(n.props.accessibilityLabel))!;
const type = (value: string) => { field().props.onChangeText(value); };
const signIn = () => screen.button(t("auth.signIn"))!;
/** The submit button of the question: the last one with this label, the screen under it keeps its own. */
const submit = () => screen.all().filter(n => n.type === "Pressable" && n.props.accessibilityLabel === t("auth.signIn")).at(-1)!;
const asked = () => screen.texts().includes(t("secondStep.title"));
const reply = async (...answers: unknown[]) => { next.push(...answers); submit().props.onPress(); await screen.settle(); };

async function open() {
  const inputs = screen.all().filter(n => n.type === "TextInput");
  inputs[0].props.onChangeText("u@example.invalid");
  inputs[1].props.onChangeText(randomUUID());
  screen.all();
  next.push(answer({ code: "SECOND_STEP_REQUIRED", error: "Enter the code.", details: { secondStepHandle: randomUUID() } }, 403));
  signIn().props.onPress();
  await screen.settle();
  field().props.ref.current = { focus };
}

beforeEach(() => {
  ui.os = "ios"; ui.path = "/login"; ui.said = []; ui.replace.mockReset(); focus.mockReset();
  setLocale("en", { persist: false });
  next = []; sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
    sent.push({ path: String(url).replace(/^.*\/api\/v1/, ""), body: JSON.parse(init.body) });
    const value = next.shift();
    if (value === undefined) throw new TypeError("Network request failed");
    return value;
  }));
  useAppStore.getState().clearAuth();
  screen = mountScreen(() => createElement(SignInFrame, null, createElement(LoginScreen)));
});
afterEach(() => { screen.unmount(); vi.unstubAllGlobals(); });

describe("the question over the sign-in screen", () => {
  it("is a field for six digits that takes the code of the phone, and signs in", async () => {
    expect(asked()).toBe(false);
    await open();
    expect(asked()).toBe(true);
    expect(field().props).toMatchObject({ keyboardType: "number-pad", autoComplete: "one-time-code", textContentType: "oneTimeCode", autoFocus: true });
    const under = screen.all().find(n => n.props.accessibilityElementsHidden !== undefined)!;
    expect(under.props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" });
    expect(submit().props.disabled).toBe(true);
    type("12 34-56 7");
    expect(field().props.value).toBe("123456");
    expect(useAppStore.getState().token).toBeNull();
    const given = session();
    await reply(answer(given));
    expect(sent.at(-1)).toMatchObject({ path: "/auth/second-step", body: { code: "123456" } });
    expect(useAppStore.getState()).toMatchObject({ token: given.token, refreshToken: given.refreshToken, tenantId: "t1" });
    expect(ui.replace).toHaveBeenCalledExactlyOnceWith("/chat");
    expect(asked()).toBe(false);
  });

  it("changes to a text field for a recovery code and back", async () => {
    await open();
    type("123");
    screen.press(t("secondStep.useRecovery"));
    expect(field().props).toMatchObject({ value: "", keyboardType: "ascii-capable", autoCapitalize: "none", autoCorrect: false, spellCheck: false, autoComplete: "off", textContentType: "none" });
    type(" ABcd-ef 12 ");
    await reply(answer({ code: "SECOND_STEP_WRONG" }, 400));
    expect(sent.at(-1)!.body.code).toBe("ABcd-ef12");
    expect(screen.texts()).toContain(t("secondStep.wrongRecovery"));
    screen.press(t("secondStep.useCode"));
    expect(field().props.keyboardType).toBe("number-pad");
    expect(screen.texts()).not.toContain(t("secondStep.wrongRecovery"));
  });

  it("says a wrong code, empties the field and keeps the focus", async () => {
    await open();
    type("111111");
    await reply(answer({ code: "SECOND_STEP_WRONG" }, 400));
    expect(field().props.value).toBe("");
    expect(focus).toHaveBeenCalledOnce();
    const line = screen.all().find(n => n.type === "Text" && n.children[0] === t("secondStep.wrong"))!;
    expect(line.props).toMatchObject({ accessible: true, accessibilityLiveRegion: "polite" });
    expect(ui.said).toEqual([t("secondStep.wrong")]);
    expect(asked()).toBe(true);
  });

  it("offers the recovery code only when the account had too many tries; an address limit only says to wait", async () => {
    await open();
    type("111111");
    await reply(answer({ error: "Too many requests" }, 429));
    expect(screen.texts()).toContain(t("secondStep.tooManyRecovery"));
    expect(screen.texts()).not.toContain(t("secondStep.tooMany"));
    expect(field().props.value).toBe("111111");
    await reply(answer({ code: "SECOND_STEP_TOO_MANY" }, 429));
    expect(screen.texts()).toContain(t("secondStep.tooMany"));
    expect(field().props.value).toBe("");
    expect(screen.button(t("secondStep.useRecovery"))!.props.disabled).toBeFalsy();
    screen.press(t("secondStep.useRecovery"));
    type("ab-cd");
    await reply(answer({ code: "SECOND_STEP_TOO_MANY" }, 429));
    expect(screen.texts()).toContain(t("secondStep.tooManyRecovery"));
    expect(field().props.value).toBe("ab-cd");
  });

  it("keeps the question and the code without a network and after a server failure", async () => {
    await open();
    type("123456");
    await reply();
    expect(screen.texts()).toContain(t("common.networkError"));
    await reply(answer({}, 503));
    expect(screen.texts()).toContain(t("common.serverError"));
    expect(field().props.value).toBe("123456");
    await reply(answer(session()));
    expect(useAppStore.getState().token).not.toBeNull();
  });

  it("goes back to the sign-in start with a sentence when it took too long", async () => {
    await open();
    type("123456");
    await reply(answer({ code: "SECOND_STEP_EXPIRED" }, 400));
    expect(asked()).toBe(false);
    expect(screen.texts()).toContain(`■ ${t("secondStep.expired")}`);
    expect(ui.said).toEqual([t("secondStep.expired")]);
    expect(signIn().props.disabled).toBe(false);
  });

  it("is busy while it sends, sends once and takes no other text", async () => {
    await open();
    type("123456");
    let release!: (value: unknown) => void;
    next.push(new Promise(done => { release = done; }));
    const { onPress } = submit().props;
    onPress(); onPress(); field().props.onSubmitEditing();
    await screen.settle();
    expect(submit().props.accessibilityState).toEqual({ disabled: true, busy: true });
    type("999999");
    expect(field().props.value).toBe("123456");
    release(answer({ code: "SECOND_STEP_WRONG" }, 400));
    await screen.settle();
    expect(sent.filter(r => r.path === "/auth/second-step")).toHaveLength(1);
    expect(submit().props.accessibilityState.busy).toBe(false);
  });
});

describe("leaving", () => {
  const ways: [string, () => void][] = [
    ["the button", () => screen.press(t("closedAccount.back"))],
    ["the Android back key", () => { ui.os = "android"; expect([...ui.back].map(run => run())).toEqual([true]); }],
    ["another screen", () => { ui.path = "/register"; screen.all(); }],
  ];
  it.each(ways)("%s ends the question; a late session signs nobody in", async (_name, leave) => {
    await open();
    type("123456");
    let release!: (value: unknown) => void;
    next.push(new Promise(done => { release = done; }));
    submit().props.onPress();
    await screen.settle();
    leave();
    release(answer(session()));
    await screen.settle();
    expect(asked()).toBe(false);
    expect(useAppStore.getState().token).toBeNull();
    expect(ui.replace).not.toHaveBeenCalled();
    expect(ui.back.size).toBe(0);
    // The sign-in screen is free again and shows no error.
    expect(signIn().props.disabled).toBe(false);
    expect(screen.texts().some(line => line.startsWith("■"))).toBe(false);
  });
});

describe("a direct session, no code asked", () => {
  /** A sign-in whose answer is still on its way. */
  async function wait() {
    const inputs = screen.all().filter(n => n.type === "TextInput");
    inputs[0].props.onChangeText("u@example.invalid");
    inputs[1].props.onChangeText(randomUUID());
    screen.all();
    let release!: (value: unknown) => void;
    next.push(new Promise(done => { release = done; }));
    signIn().props.onPress();
    await screen.settle();
    return release;
  }
  it("is not taken once the person has gone to another sign-in screen", async () => {
    const release = await wait();
    ui.path = "/register";
    screen.all();
    release(answer(session()));
    await screen.settle();
    expect(useAppStore.getState().token).toBeNull();
    expect(ui.replace).not.toHaveBeenCalled();
  });
  it.each([["the app went to the background and came back", ["/login"]], ["a link led out and the guard led back", ["/runs/r1", "/login"]]])(
    "is taken when %s", async (_name, paths) => {
      const release = await wait();
      for (const path of paths) { ui.path = path; screen.all(); await screen.settle(); }
      release(answer(session()));
      await screen.settle();
      expect(useAppStore.getState().token).not.toBeNull();
      expect(ui.replace).toHaveBeenCalledExactlyOnceWith("/chat");
    });
  it("a link that leads out and back does not take the open question away", async () => {
    await open();
    for (const path of ["/runs/r1", "/login"]) { ui.path = path; screen.all(); }
    expect(asked()).toBe(true);
  });
});

it("a refused code may be wrong or already used, in every language in its own words", () => {
  const used = { en: "already used", tr: "zaten kullanıl", "es-419": "ya se usó", "pt-BR": "já foi usado", de: "schon benutzt", fr: "déjà été utilisé", ja: "使用済み", ar: "سبق استخدامه", it: "già stato usato", ko: "이미 사용", id: "sudah dipakai", pl: "już użyty", hi: "पहले ही इस्तेमाल", "zh-Hans": "已使用" };
  expect(Object.keys(used).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    for (const key of ["secondStep.wrong", "secondStep.wrongRecovery"]) expect(t(key), `${locale} ${key}`).toContain(used[locale]);
  }
});

it("takes the digits of Arabic, Persian and Hindi keyboards and a pasted code", () => {
  expect(sixDigits("١٢٣٤٥٦")).toBe("123456");
  expect(sixDigits("۱۲۳۴۵۶")).toBe("123456");
  expect(sixDigits("१२३ ४५६")).toBe("123456");
  expect(sixDigits(" 123 456 789")).toBe("123456");
  expect(recoveryCode(` ${"a".repeat(70)}`)).toHaveLength(64);
});

it("has every text in every language, and a code reads from the left in Arabic too", async () => {
  const keys = ["auth.sessionEnded", ...["title", "body", "code", "recoveryBody", "recoveryCode", "useRecovery", "useCode", "wrong", "wrongRecovery",
    "tooMany", "tooManyRecovery", "expired"].map(key => `secondStep.${key}`)];
  const english = keys.map(key => t(key));
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    keys.forEach((key, i) => {
      expect(t(key), `${locale} ${key}`).not.toBe(key);
      if (locale !== "en") expect(t(key), `${locale} ${key}`).not.toBe(english[i]);
    });
  }
  setLocale("ar", { persist: false });
  await open();
  expect(field().props.style.at(-1)).toMatchObject({ writingDirection: "ltr", textAlign: "right" });
  expect(screen.all().find(n => n.children[0] === t("secondStep.body"))!.props.style.writingDirection).toBe("rtl");
});
