import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement, useEffect } from "react";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// KOD-07: the real panel with the real preview check, signer guard, api client, store and translations. The server is synthetic and
// keeps the platform's contract (approval/artifact-review.md); its signature check is real. Not a device test.
const ui = vi.hoisted(() => ({ appState: new Set<(state: string) => void>(), state: { currentState: "active" }, blur: new Set<() => void>(), phone: null as any, os: "ios", said: [] as string[],
  window: { width: 390, height: 844, fontScale: 1 } }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ActivityIndicator"].map(n => [n, n])),
  Platform: { get OS() { return ui.os; }, select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { get currentState() { return ui.state.currentState; }, addEventListener: (_: string, cb: (state: string) => void) => { ui.appState.add(cb); return { remove: () => ui.appState.delete(cb) }; } },
  AccessibilityInfo: { announceForAccessibility: () => {} }, NativeModules: {},
  useColorScheme: () => "light", useWindowDimensions: () => ui.window,
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("../components/Icon", () => ({ Icon: "Icon" }));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: (_: string, cb: () => void) => { ui.blur.add(cb); return () => ui.blur.delete(cb); } };
  return { useNavigation: () => navigation, useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_: string, text: string) => createHash("sha256").update(text).digest("hex"),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./announceCommand", () => ({ announceCommand: (text: string) => ui.said.push(text) }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => ui.phone }));

import { DraftReviewPanel } from "../components/DraftReviewPanel";
import { artifactPrefix, isArtifactInput, isArtifactWordsInput } from "./artifactSigner";
import { draftReviewEnabled } from "./draftReview";
import { DRAFT_REVIEW_COPY_FOR_TESTS, draftReviewCopy as c } from "./draftReviewCopy";
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { getAuthSessionSnapshot, useAppStore } from "./store";

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const ref = () => randomBytes(16).toString("hex");
const session = "ps-owner-1", device = { deviceId: "phone:1", keyId: "key:1" };
let handle: string, text: string, review: any, decided: string | null, requests: { path: string; body: any; headers: Headers }[];
let pendingAnswer: (() => unknown) | null, decideAnswer: (() => unknown) | null, previewAnswer: (() => unknown) | null;
let onSign: () => void, takesWords: boolean, said: string | null;
const newKeys = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });
let screen: ReturnType<typeof mountScreen>, ended: AbortController, keys: ReturnType<typeof newKeys>;
const sent = (path: string) => requests.filter(r => r.path === "/artifact-review/v1/" + path);
const front = (state: string) => { ui.state.currentState = state; ui.appState.forEach(cb => cb(state)); };
const digest = () => createHash("sha256").update(text).digest("hex");
const button = (title: string) => screen.all().find(n => n.type === "Pressable" && n.props.accessibilityLabel === title);

function publish(body = "1. Read all of it\n2. Sign it", kind = "PLAN") {
  text = body; decided = null;
  const refs = { actorRef: ref(), deviceRef: ref(), sessionRef: ref(), phoneSessionRef: ref(), tenantRef: ref(), runRef: ref(), approvalRef: ref(), actionRef: ref() };
  review = { approvalId: randomUUID(), runId: "pdr_" + randomUUID(), sessionId: session, kind, revision: randomUUID(), digest: digest(),
    actionHash: "v1:" + randomBytes(32).toString("hex"), nonce: randomBytes(24).toString("base64url"), expiresAtMs: Date.now() + 290_000, references: refs };
}
const signing = () => ({ tenantId: "tenant-A", userId: "A", sessionId: session, ...device, runId: review.runId, approvalId: review.approvalId,
  actionId: review.revision, actionHash: review.actionHash, nonce: review.nonce, expiresAtMs: review.expiresAtMs });
async function poll() { await vi.advanceTimersByTimeAsync(4_000); await settle(); }
async function settle() { const drawn = screen.settle(); await vi.advanceTimersByTimeAsync(20); await drawn; }

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  useAppStore.setState({ offlineMode: false });
  handle = randomBytes(32).toString("hex");
  keys = newKeys();
  ended = new AbortController();
  requests = []; review = null; decided = null; pendingAnswer = decideAnswer = previewAnswer = null; onSign = () => {}; takesWords = false; said = null;
  ui.said = []; ui.os = "ios"; ui.window = { width: 390, height: 844, fontScale: 1 }; ui.state.currentState = "active";
  ui.phone = { userId: "A", tenantId: "tenant-A", generation: getAuthSessionSnapshot().generation, signal: ended.signal,
    enrolled: () => !ended.signal.aborted, active: () => !ended.signal.aborted, handle: () => ended.signal.aborted ? null : handle, credential: () => device,
    confirmArtifact: async (input: string, signal: AbortSignal) => {
      onSign();
      if (signal.aborted || !isArtifactInput(input, artifactPrefix("tenant-A", "A", device.deviceId, device.keyId))) throw new Error("refused");
      return sign("sha256", Buffer.from(input), { key: keys.privateKey as any, dsaEncoding: "ieee-p1363" }).toString("base64url");
    },
    signsArtifactWords: () => true,
    confirmArtifactWords: async (input: string, signal: AbortSignal) => {
      onSign();
      if (signal.aborted || !isArtifactWordsInput(input, artifactPrefix("tenant-A", "A", device.deviceId, device.keyId, 2))) throw new Error("refused");
      return sign("sha256", Buffer.from(input), { key: keys.privateKey as any, dsaEncoding: "ieee-p1363" }).toString("base64url");
    } };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, ""), headers = new Headers(init.headers), body = JSON.parse(init.body);
    requests.push({ path, body, headers });
    if (headers.get("X-Braavo-Pairing-Handle") !== handle) return reply({ error: "denied" }, 403);
    if (path.endsWith("/pending")) return await pendingAnswer?.() ?? reply({ serverNowMs: Date.now(), review: decided ? null : review });
    if (body.approvalId !== review?.approvalId || decided) return reply({ error: "denied" }, 403);
    if (path.endsWith("/preview")) return await previewAnswer?.() ?? reply({ version: takesWords && body.version ? "artifact-review.v2" : "artifact-review.v1", complete: true, kind: review.kind, revision: review.revision,
      digest: review.digest, text, signing: signing() });
    const { envelope, decision, words } = body.confirmation, p = envelope.payload;
    const withWords = words === undefined ? {} : { wordsDigest: createHash("sha256").update(words, "utf8").digest("hex") };
    if (words !== undefined && (!takesWords || decision !== "REJECTED" || envelope.version !== 2)) return reply({ error: "denied" }, 403);
    const input = JSON.stringify(["braavo.signed-approval", words === undefined ? 1 : 2, "ES256", p.tenantId, p.userId, p.deviceId, p.keyId, p.sessionId, p.runId, p.approvalId,
      p.actionId, p.actionHash, p.nonce, p.expiresAtMs, p.decision, ...Object.values(withWords)]);
    if (!verify("sha256", Buffer.from(input), { key: keys.publicKey as any, dsaEncoding: "ieee-p1363" }, Buffer.from(envelope.signature, "base64url")) ||
        JSON.stringify(p) !== JSON.stringify({ ...Object.fromEntries(Object.keys(p).map(k => [k, (signing() as any)[k]])), decision, ...withWords })) return reply({ error: "denied" }, 403);
    decided = decision; said = words ?? null;
    const { actorRef, deviceRef, sessionRef, phoneSessionRef, ...scope } = review.references;
    return await decideAnswer?.() ?? reply({ protocol: "braavo.decision-audit", version: words === undefined ? 1 : 2, ...withWords, receiptRef: ref(), decision, decidedAtMs: Date.now(),
      actorRef, deviceRef, sessionRef, phoneSessionRef, scope });
  }));
  mount();
  await settle();
});
function mount() { screen = mountScreen(() => createElement(DraftReviewPanel, { generation: getAuthSessionSnapshot().generation })); }
afterEach(() => { screen.unmount(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("draft review on the phone", () => {
  it("waits, shows the whole draft, signs once with the enrolled key and says that nothing was started", async () => {
    expect(screen.texts()).toContain(c("none"));
    publish("1. Read all of it\n2. Sign​ it");
    await poll();
    expect(screen.texts()).toEqual(expect.arrayContaining([c("title"), c("read"), c("plan"), "\u200e1. Read all of it\n\u200e2. Sign\u2066[U+200B]\u2069 it", `\u200e${review.revision}`]));
    const press = button(t("approvals.approve"))!.props.onPress;
    press(); press();
    await settle();
    expect(sent("decide")).toHaveLength(1);
    expect(decided).toBe("APPROVED");
    expect(screen.texts()).toContain(c("APPROVED"));
    expect(screen.texts().join()).not.toContain("Read all of it\n");
    expect(ui.said).toEqual([c("APPROVED")]);
    // The answer stays readable after the next polls and after the phone session ended.
    await poll();
    ended.abort();
    await poll();
    expect(screen.texts()).toContain(c("APPROVED"));
    for (const r of requests) expect(JSON.stringify(r.body)).not.toContain(handle);
  });

  // No layout runs here. What this keeps is the condition for reaching both buttons: the panel grows with its text, inside the one
  // scroll view of the settings screen.
  it.each([1, 3.1])("keeps both answers below a long plan on a low screen, text size %s: nothing on the way has a height, a cut or a scroll of its own", async fontScale => {
    ui.window = { width: 320, height: 480, fontScale };
    publish(Array.from({ length: 48 }, (_, i) => `${i + 1}. Check group ${i + 1} and note what changed.`).join("\n") + "\nLast line");
    await poll();
    const drawn = screen.all(), titles = ["approvals.approve", "approvals.reject"].map(key => t(key));
    const at = titles.map(title => drawn.findIndex(n => n.type === "Pressable" && n.props.accessibilityLabel === title));
    const plan = drawn.findIndex(n => n.type === "Text" && n.children.join("").includes("Last line"));
    expect(plan).toBeGreaterThan(-1);
    expect(at[0]).toBeGreaterThan(plan);
    expect(at[1]).toBeGreaterThan(at[0]);
    const style = (n: (typeof drawn)[number]) => Object.assign({}, ...[typeof n.props.style === "function" ? n.props.style({ pressed: false }) : n.props.style].flat(9).filter(Boolean));
    for (const n of drawn) {
      const own = style(n);
      for (const key of ["height", "maxHeight", "position", "flexBasis", "aspectRatio"]) expect(own[key], `${n.type} ${key}`).toBeUndefined();
      if (n.type !== "Pressable") expect(own.overflow, n.type).toBeUndefined();
      expect(n.props.numberOfLines, n.type).toBeUndefined();
      expect(n.type).not.toMatch(/Scroll|List/);
    }
    button(titles[1])!.props.onPress();
    await settle();
    expect(decided).toBe("REJECTED");
  });

  it("stands in the one scroll view of the settings screen, in nothing of a fixed height", () => {
    /** The opening tags around an element, from the outside in. */
    const around = (path: string, name: string): string[] => {
      const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const found: string[][] = [];
      const visit = (node: ts.Node, open: string[]): void => {
        const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
        if (tag?.tagName.getText(file) === name) found.push(open);
        ts.forEachChild(node, (child) => visit(child, tag ? [...open, tag.getText(file)] : open));
      };
      visit(file, []);
      expect(found, name).toHaveLength(1);
      return found[0];
    };
    const page = around("app/settings/index.tsx", "TrustedDevices");
    const scroll = page.findIndex((tag) => tag.startsWith("<ScrollView"));
    expect(page.filter((tag) => /^<\w*(ScrollView|List)\b/.test(tag))).toHaveLength(1);
    expect(page[scroll]).not.toContain("scrollEnabled");
    const inside = [...page.slice(scroll + 1), ...around("components/TrustedDevices.tsx", "DraftReviewPanel")];
    for (const tag of inside) expect(tag).not.toMatch(/\b(maxHeight|height)\s*:|overflow|\bh-|max-h-/);
  });

  it("signs a rejection through the Face ID pause, but drops the draft on a real leave", async () => {
    publish("A spec", "SPEC");
    await poll();
    expect(screen.texts()).toContain(c("spec"));
    onSign = () => { front("inactive"); front("active"); };
    button(t("approvals.reject"))!.props.onPress();
    await settle();
    expect(screen.texts()).toContain(c("REJECTED"));

    publish("Second");
    await poll();
    expect(screen.texts()).toContain("\u200eSecond");
    onSign = () => front("background");
    button(t("approvals.approve"))!.props.onPress();
    await settle();
    expect(sent("decide")).toHaveLength(1);
    front("active");
    await poll();
    // Still open on the server, and this phone will not answer it twice.
    expect(screen.texts()).toContain(c("unsent"));
    expect(button(t("approvals.approve"))).toBeUndefined();
  });

  it("hides the draft when the app leaves the front and shows it again after", async () => {
    publish();
    await poll();
    expect(button(t("approvals.approve"))).toBeDefined();
    front("inactive");
    await settle();
    expect(screen.texts().join()).not.toContain("Sign it");
    front("active");
    await settle();
    expect(screen.texts().join()).toContain("Sign it");
  });

  it("follows a replacement and a withdrawal", async () => {
    publish("First");
    await poll();
    const old = button(t("approvals.approve"))!.props.onPress;
    publish("Second");
    await poll();
    expect(screen.texts()).toContain("\u200eSecond");
    expect(screen.texts().join()).not.toContain("First");
    old();
    await settle();
    expect(sent("decide")).toHaveLength(0);
    expect(button(t("approvals.approve"))).toBeDefined();
    review = null;
    await poll();
    expect(screen.texts()).toContain(c("none"));
  });

  it("OTO-02: the same text under a new number is the same question: the text stays, only the new number is signed", async () => {
    publish("Same words");
    review.expiresAtMs = Date.now() + 10_000;
    await poll();
    const old = review.approvalId, oldPress = button(t("approvals.approve"))!.props.onPress;
    expect(screen.texts()).toContain(t("approvals.waiting.asLongAsOpen"));
    // Its time is over and the computer has not sent it again yet: readable, but nothing to press.
    await poll();
    review = null;
    await poll();
    expect(screen.texts()).toContain("\u200eSame words");
    expect(button(t("approvals.approve"))).toBeUndefined();
    expect(button(t("approvals.reject"))).toBeUndefined();
    oldPress();
    await settle();
    expect(sent("decide")).toHaveLength(0);
    publish("Same words");
    await poll();
    expect(screen.texts()).toContain("\u200eSame words");
    expect(ui.said).toEqual([]);
    oldPress();
    await settle();
    expect(sent("decide")).toHaveLength(0);
    button(t("approvals.approve"))!.props.onPress();
    await settle();
    expect(sent("decide").map(r => r.body.approvalId)).toEqual([review.approvalId]);
    expect(review.approvalId).not.toBe(old);
    expect(decided).toBe("APPROVED");
  });

  it("OTO-02: an ended draft that does not come again goes away, and at once when the app is left", async () => {
    for (const leave of [false, true]) {
      publish("Same words");
      review.expiresAtMs = Date.now() + 6_000;
      await poll();
      review = null;
      await poll();
      expect(screen.texts()).toContain("\u200eSame words");
      if (leave) { front("background"); await settle(); } else for (let i = 0; i < 5; i++) await poll();
      expect(screen.texts().join()).not.toContain("Same words");
      front("active");
      await poll();
      expect(screen.texts()).toContain(c("none"));
    }
  });

  it("asks again after one failed read, and says it is loading meanwhile", async () => {
    publish();
    let fail = 1;
    previewAnswer = () => fail-- > 0 ? reply({ error: "busy" }, 502) : undefined;
    await poll();
    expect(sent("preview")).toHaveLength(1);
    expect(screen.texts()).toContain(c("failed"));
    expect(button(t("approvals.approve"))).toBeUndefined();
    await poll();
    expect(button(t("approvals.approve"))).toBeDefined();
  });

  it("says that nothing was sent when the signature was cancelled", async () => {
    publish();
    await poll();
    onSign = () => { ended.abort(); throw new Error("cancelled"); }; // the real session ends with a cancelled prompt
    button(t("approvals.approve"))!.props.onPress();
    await settle();
    expect(sent("decide")).toHaveLength(0);
    expect(screen.texts()).toContain(c("unsent"));
    expect(ui.said).toEqual([c("unsent")]);
  });

  it("shows a text of two writing directions a second time in its signed order, and names stacked signs", async () => {
    publish("احذف 12 files\nplain e\u0301\u0301\u0301");
    await poll();
    expect(screen.texts()).toContain("احذف 12 files\n\u200eplain e\u0301\u0301⁦[U+0301]⁩");
    // Only the line whose order changes; the other one is read as it is written.
    expect(screen.texts()).toContain("\u200e\u202dاحذف 12 files\u202c");
  });

  it("goes away when the phone session ends while it could not ask", async () => {
    pendingAnswer = () => reply({ error: "denied" }, 403);
    await poll();
    expect(screen.texts()).toContain(c("failed"));
    ended.abort();
    await settle();
    expect(screen.texts()).toEqual([]);
  });

  it("never says approved without the server's receipt", async () => {
    publish();
    await poll();
    decideAnswer = () => reply({ ok: true });
    button(t("approvals.approve"))!.props.onPress();
    await settle();
    expect(screen.texts()).toContain(c("unknown"));
    expect(screen.texts()).not.toContain(c("APPROVED"));
  });

  it("shows nothing it cannot prove: another digest, a foreign account, extra fields, too long a time", async () => {
    for (const break_ of [() => { review.digest = "0".repeat(64); }, () => { text += "!"; }, () => { review.tenantId = "tenant-A"; },
      () => { review.references.sessionRef = review.references.phoneSessionRef; }, () => { review.expiresAtMs = Date.now() + 400_000; }]) {
      publish(); break_();
      await poll();
      expect(button(t("approvals.approve"))).toBeUndefined();
    }
    expect(sent("decide")).toHaveLength(0);
    review = null;
    await poll();
    pendingAnswer = () => reply({ error: "denied" }, 403);
    await poll();
    expect(screen.texts()).toContain(c("failed"));
    pendingAnswer = null;
    await poll();
    expect(screen.texts()).toContain(c("none"));
  });

  it("asks nothing without a linked phone session, in the background or after another sign-in", async () => {
    front("background");
    const before = requests.length;
    await poll();
    expect(requests).toHaveLength(before);
    screen.unmount();
    ui.phone = { ...ui.phone, enrolled: () => false };
    mount();
    front("active");
    await poll();
    expect(requests).toHaveLength(before);
    expect(screen.texts()).toEqual([]);
  });

  describe("with a reason", () => {
    const field = () => screen.all().find(n => n.type === "TextInput");
    const type = async (words: string) => { field()!.props.onChangeText(words); await settle(); };
    const press = async (title: string) => { button(title)!.props.onPress(); await settle(); };
    const no = () => t("approvals.reject"), yes = () => t("approvals.approve");
    beforeEach(() => { vi.stubEnv("EXPO_PUBLIC_ARTIFACT_REVIEW_WORDS", "1"); takesWords = true; });

    it("asks why, and signs and sends exactly what stands in the field", async () => {
      publish();
      await poll();
      expect(field()).toBeUndefined();
      await press(no());
      expect(sent("decide")).toHaveLength(0);
      expect(field()!.props.accessibilityLabel).toBe(c("reason"));
      expect(ui.said).toEqual([c("reason")]);
      expect(screen.texts()).toContain(c("reasonNote"));
      expect(button(yes())).toBeUndefined();
      await type("Önce testler.\r\nSonra\u202e \"küçük\" adımlar 👍🏽");
      expect(field()!.props.value).toBe("Önce testler.\nSonra \"küçük\" adımlar 👍🏽");
      await press(no());
      expect([decided, said]).toEqual(["REJECTED", "Önce testler.\nSonra \"küçük\" adımlar 👍🏽"]);
      expect(screen.texts()).toContain(c("REJECTED"));
    });

    it("rejects without a reason as before when nothing can be read in the field", async () => {
      for (const nothing of [null, "  \n", "\u200b"]) {
        publish("Plan " + nothing);
        await poll();
        await press(no());
        if (nothing) await type(nothing);
        await press(no());
        expect([decided, said]).toEqual(["REJECTED", null]);
        expect(sent("decide").at(-1)!.body.confirmation).not.toHaveProperty("words");
      }
    });

    it("offers no field when the switch is off, or the server or the computer does not take words", async () => {
      for (const change of [() => vi.stubEnv("EXPO_PUBLIC_ARTIFACT_REVIEW_WORDS", ""), () => { vi.stubEnv("EXPO_PUBLIC_ARTIFACT_REVIEW_WORDS", "1"); takesWords = false; }]) {
        change();
        publish("Plan " + randomUUID());
        await poll();
        expect(sent("preview").at(-1)!.body).toEqual(takesWords ? { approvalId: review.approvalId } : { approvalId: review.approvalId, version: "artifact-review.v2" });
        await press(no());
        expect([field(), decided, said]).toEqual([undefined, "REJECTED", null]);
      }
    });

    it("keeps what was typed through Cancel, a leave, a new number and a cancelled signature", async () => {
      publish("Same words");
      review.expiresAtMs = Date.now() + 10_000;
      await poll();
      await press(no());
      await type("Too big");
      await press(t("common.cancel"));
      expect(field()).toBeUndefined();
      expect(button(yes())).toBeDefined();
      await press(no());
      expect(field()!.props.value).toBe("Too big");
      // The time of this number is over: one can go on writing, and there is nothing to press.
      await poll(); await poll();
      review = null;
      await poll();
      expect(button(no())).toBeUndefined();
      await type("Too big, split it");
      publish("Same words");
      await poll();
      expect(field()!.props.value).toBe("Too big, split it");
      front("background");
      await settle();
      expect(JSON.stringify(screen.texts())).not.toContain("Same words");
      expect(field()).toBeUndefined();
      front("active");
      await settle();
      expect(field()!.props.value).toBe("Too big, split it");
      onSign = () => { throw new Error("cancelled"); };
      await press(no());
      expect(screen.texts()).toContain(c("unsent"));
      onSign = () => {};
      publish("Same words");
      await poll();
      expect(field()!.props.value).toBe("Too big, split it");
      await press(no());
      expect(said).toBe("Too big, split it");
      // Answered: the next question starts empty.
      publish("Same words");
      await poll();
      expect(field()).toBeUndefined();
      await press(no());
      expect(field()!.props.value).toBe("");
    });

    it("never shows the words about one draft beside another, and sends none with an approval", async () => {
      publish("First");
      await poll();
      await press(no());
      await type("About the first");
      publish("Second");
      await poll();
      expect(field()).toBeUndefined();
      await press(no());
      expect(field()!.props.value).toBe("");
      await type("About the second");
      await press(t("common.cancel"));
      await press(yes());
      expect([decided, said]).toEqual(["APPROVED", null]);
      expect(JSON.stringify(sent("decide"))).not.toContain("About");
    });

    it("says when it is too long and sends nothing then", async () => {
      publish();
      await poll();
      await press(no());
      await type("👍".repeat(1000));
      expect(button(no())!.props.disabled).toBeFalsy();
      await type("👍".repeat(1001));
      expect(screen.texts()).toContain(c("reasonLong").replace("{n}", "1001"));
      expect(button(no())!.props.disabled).toBe(true);
      await press(no());
      expect(sent("decide")).toHaveLength(0);
      await type("Short");
      await press(no());
      expect(said).toBe("Short");
    });
  });

  it("is off unless the build says 1", () => {
    for (const [value, on] of [[undefined, false], ["true", false], ["0", false], ["1", true]] as const) {
      vi.stubEnv("EXPO_PUBLIC_ARTIFACT_REVIEW", value);
      expect(draftReviewEnabled()).toBe(on);
    }
    vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
    expect(draftReviewEnabled()).toBe(false);
  });

  it("has every text in every language", () => {
    const keys = Object.keys(DRAFT_REVIEW_COPY_FOR_TESTS.en).sort();
    for (const locale of SUPPORTED_LOCALES) {
      const copy = DRAFT_REVIEW_COPY_FOR_TESTS[locale] as Record<string, string>;
      expect(Object.keys(copy).sort()).toEqual(keys);
      if (locale !== "en") for (const key of keys) if (key !== "plan") expect(copy[key]).not.toBe((DRAFT_REVIEW_COPY_FOR_TESTS.en as any)[key]);
      expect(copy.reasonLong.split("{n}")).toHaveLength(2);
    }
  });
});
