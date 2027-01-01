import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real run screen, approval card and drafts screen with the real api client, store and texts. The server, the phone's
// files and its player are stand-ins. Not a device test: nothing here is heard or seen.
const native = vi.hoisted(() => ({
  files: new Map<string, Uint8Array | null>(), folders: new Set<string>(), writeFails: false, ids: 0,
  players: [] as { uri: string; playing: boolean; status: ((e: { status: string }) => void)[]; changed: ((e: { isPlaying: boolean }) => void)[] }[],
  blur: [] as (() => void)[], focused: true, app: "active", held: null as null | { id: string; release: () => void; wait: Promise<void> }, polls: new Map<number, { load: () => unknown }>(),
}));
vi.mock("expo-file-system", () => {
  class Directory {
    uri: string;
    constructor(...parts: string[]) { this.uri = parts.join("/"); }
    get exists() { return native.folders.has(this.uri); }
    create() { native.folders.add(this.uri); }
    delete() { native.folders.delete(this.uri); for (const uri of native.files.keys()) if (uri.startsWith(`${this.uri}/`)) native.files.delete(uri); }
  }
  class File {
    uri: string;
    constructor(folder: Directory, name: string) { this.uri = `${folder.uri}/${name}`; }
    create() { native.files.set(this.uri, null); }
    write(bytes: Uint8Array) { if (native.writeFails) throw new Error("full"); native.files.set(this.uri, bytes); }
    delete() { native.files.delete(this.uri); }
  }
  return { Directory, File, Paths: { cache: "file:///cache" } };
});
vi.mock("expo-video", async () => {
  const React = await import("react");
  return {
    VideoView: "VideoView",
    useVideoPlayer: (uri: string, setup: (p: any) => void) => {
      const [player] = React.useState(() => {
        const made = { uri, playing: false, status: [] as ((e: { status: string }) => void)[], changed: [] as ((e: { isPlaying: boolean }) => void)[] };
        const turn = (on: boolean) => { if (made.playing === on) return; made.playing = on; made.changed.forEach(heard => heard({ isPlaying: on })); };
        const api = { made, get playing() { return made.playing; }, play: () => turn(true), pause: () => turn(false),
          addListener: (name: string, heard: any) => {
            const list: any[] = name === "statusChange" ? made.status : made.changed;
            list.push(heard);
            return { remove: () => { list.splice(list.indexOf(heard), 1); } };
          } };
        native.players.push(made);
        setup(api);
        return api;
      });
      return player;
    },
  };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => `file-${++native.ids}`, digest: async () => new ArrayBuffer(32), CryptoDigestAlgorithm: { SHA256: "SHA-256" } }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator", "RefreshControl", "Image"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: () => {}, isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, AppState: { get currentState() { return native.app; }, addEventListener: () => ({ remove: () => {} }) },
  Alert: { alert: () => {} }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => native.focused, addListener: (name: string, heard: () => void) => { if (name === "blur") native.blur.push(heard); return () => { native.blur = native.blur.filter(one => one !== heard); }; } };
  const router = { push: () => {}, replace: () => {}, back: () => {} };
  return { router, usePathname: () => "/", useNavigation: () => navigation, useRouter: () => router, useLocalSearchParams: () => ({ id: "run-1" }), useFocusEffect: (fn: any) => useEffect(fn, [fn]) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: async () => ({}), WebBrowserPresentationStyle: {} }));
vi.mock("expo-notifications", () => ({ getPermissionsAsync: async () => ({ status: "denied", granted: false }) }));
vi.mock("./notifications", () => ({ NOTIFICATION_TOOLS: false, hasPushSessionAuthority: () => true }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/Toggle", () => ({ Toggle: () => null }));
vi.mock("../components/ExternalAutomationPanel", () => ({ ExternalAutomationPanel: () => null, HeldControls: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useFocusPoll", () => ({ useFocusPoll: (load: () => unknown, { intervalMs, enabled = true }: any) => {
  native.polls.set(intervalMs, { load });
  useEffect(() => { if (enabled) void load(); }, [enabled]);
} }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/BrandMascot", () => ({ BrandMascot: () => null }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => createElement("View", { testID: "report" }) }));
vi.mock("../components/RunChat", () => ({ RunChat: () => null }));
vi.mock("./offlineFallback", () => ({ withOfflineFallback: async (fn: any) => ({ ran: true, result: await fn() }) }));

import RunScreen from "../app/runs/[id]";
import DraftsScreen from "../app/drafts";
import { ApprovalCard } from "../app/(tabs)/approvals";
import { KeptMediaBox } from "../components/KeptMedia";
import { setOfflineModeAccessor } from "./api";
import { getLocale, setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { hiddenFields } from "./inboxModel";
import { fileType, keptMedia, mediaIdOf } from "./keptMedia";
import { cleanKeptMedia, writeKeptMedia } from "./keptMediaFile";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const TYPES = { pic: "image/jpeg", snd: "audio/mpeg; charset=binary", vid: "video/mp4" } as Record<string, string>;
const json = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
const call = (toolName: string, mediaId: unknown, status = "COMPLETED") => ({ id: `call-${mediaId}`, toolName, status, output: { status: "COMPLETED", mediaId, expiresAt: "2027-01-30T10:00:00.000Z" } });
const step = (...toolCalls: unknown[]) => ({ id: "step-1", stepIndex: 0, name: "Make the post", status: "COMPLETED", toolCalls });

/** The routes of the real server (media-assets.ts): what is kept, what is still being made, what will not come. */
let kept: Record<string, { type: string; fails?: [number, string]; details?: unknown }>;
let run: any, drafts: any[], asked: string[], down: boolean;
const fetcher = vi.fn(async (url: string) => {
  const path = String(url).replace(/^.*\/api\/v1/, "");
  const media = /^\/media\/assets\/(.+)$/.exec(path)?.[1];
  if (media) {
    asked.push(media);
    if (down) throw new TypeError("synthetic disconnect");
    if (native.held?.id === media) await native.held.wait;
    const file = kept[media];
    if (!file) return json({ error: "Not found" }, 404);
    if (file.fails) return json({ error: "no", code: file.fails[1], details: file.details }, file.fails[0]);
    return { ok: true, status: 200, headers: new Headers({ "Content-Type": file.type }), arrayBuffer: async () => new TextEncoder().encode(media).buffer, json: async () => { throw new Error("not JSON"); } };
  }
  if (path.startsWith("/runs/run-1")) return json(run);
  if (path.startsWith("/companies")) return json([{ id: "company-1", name: "Invented", status: "ACTIVE" }]);
  if (path.startsWith("/drafts")) return json(drafts);
  return json({ error: "Not found" }, 404);
});

let screen: ReturnType<typeof mountScreen>;
const signIn = (token = "session-A", tenant = "tenant-A") => useAppStore.getState().setAuth(token, tenant, { id: "A", email: "a@example.invalid", name: "A" });
beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  signIn();
  native.files.clear(); native.folders.clear(); native.players.length = 0; native.blur = []; native.writeFails = false; native.ids = 0; native.focused = true; native.app = "active"; native.held = null;
  kept = { pic1: { type: TYPES.pic! }, snd1: { type: TYPES.snd! }, vid1: { type: TYPES.vid! } };
  run = { id: "run-1", companyId: "company-1", status: "COMPLETED", createdAt: "2026-12-31T08:00:00.000Z", approvals: [], pipeline: { id: "p1", name: "Post" },
    steps: [step(call("generate_image", "pic1"), call("text_to_speech", "snd1"), call("generate_video", "vid1"))] };
  drafts = []; asked = []; down = false;
  fetcher.mockClear();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => { screen?.unmount(); setOfflineModeAccessor(null); vi.unstubAllGlobals(); });

const mount = async (element: () => any) => { screen = mountScreen(element); await screen.settle(); await screen.settle(); };
const openRun = () => mount(() => createElement(RunScreen));
const boxes = () => screen.all().filter(n => n.props.testID === "kept-media-file");
const images = () => screen.all().filter(n => n.type === "Image");
const videos = () => screen.all().filter(n => n.type === "VideoView");
const press = async (label: string) => { screen.press(label); await screen.settle(); };
const filesNow = () => [...native.files.keys()];
const LISTEN = "Listen: Sound · Make the post", WATCH = "Watch: Video · Make the post";

describe("what a run made", () => {
  it("a picture comes by itself; a sound and a video only on a press, and then play", async () => {
    await openRun();
    expect(screen.texts()).toContain(t("keptMedia.title"));
    expect(screen.texts()).toContain("Picture · Make the post");
    expect(asked).toEqual(["pic1"]);
    expect(images().map(n => [n.props.source.uri, n.props.accessibilityLabel])).toEqual([["file:///cache/kept-media/file-1.jpg", "Picture · Make the post"]]);
    expect(videos()).toHaveLength(0);
    await press(LISTEN);
    await press(WATCH);
    expect(asked).toEqual(["pic1", "snd1", "vid1"]);
    expect(videos().map(n => n.props.accessibilityLabel)).toEqual(["Sound · Make the post", "Video · Make the post"]);
    expect(videos().every(n => n.props.nativeControls)).toBe(true);
    // The video that started stopped the sound.
    expect(native.players.map(p => [p.uri, p.playing])).toEqual([["file:///cache/kept-media/file-2.mp3", false], ["file:///cache/kept-media/file-3.mp4", true]]);
    expect(new TextDecoder().decode(native.files.get("file:///cache/kept-media/file-2.mp3")!)).toBe("snd1");
  });
  it("asks with the session", async () => {
    await openRun();
    const [url, init] = fetcher.mock.calls.find(([u]) => String(u).includes("/media/assets/pic1"))! as unknown as [string, any];
    expect(url).toMatch(/\/media\/assets\/pic1$/);
    expect(init.headers.Authorization).toBe("Bearer session-A");
  });
  it("stands last on the page, and a file has its room before it comes", async () => {
    await openRun();
    const all = screen.all();
    expect(all.findIndex(n => n.props.testID === "kept-media")).toBeGreaterThan(all.findIndex(n => n.props.testID === "report"));
    const heights = () => boxes().map(box => { const style = (box.children[1] as any).props.style; return style.height ?? style.minHeight; });
    expect(heights()).toEqual([260, 132, 260]);
    await press(LISTEN);
    await press(WATCH);
    expect(heights()).toEqual([260, 132, 260]);
  });
  it("a run that made nothing, or an older server, leaves the screen as it was", async () => {
    run.steps = [step({ id: "c", toolName: "generate_image", status: "COMPLETED" }, call("generate_image", "pic1", "FAILED"), call("send_email", "pic1"), call("generate_image", "../x"))];
    await openRun();
    expect(screen.all().some(n => n.props.testID === "kept-media")).toBe(false);
    expect(asked).toEqual([]);
  });
  it.each([
    [409, "MEDIA_NOT_READY", "keptMedia.making", "keptMedia.look"],
    [410, "MEDIA_FAILED", "keptMedia.failed", null],
    [404, undefined, "keptMedia.gone", null],
    [500, undefined, "keptMedia.error", "keptMedia.again"],
  ])("a video that answers %i says so", async (status, code, words, button) => {
    kept.vid1 = { type: TYPES.vid!, fails: [status as number, code as string] };
    await openRun();
    await press(WATCH);
    expect(screen.texts()).toContain(t(words as string));
    expect(videos()).toHaveLength(0);
    expect(screen.button(`${button ? t(button as string) : "Watch"}: Video · Make the post`) !== undefined).toBe(!!button);
    if (!button) return;
    kept.vid1 = { type: TYPES.vid! };
    await press(`${t(button as string)}: Video · Make the post`);
    expect(videos()).toHaveLength(1);
    expect(native.players[0]!.playing).toBe(true);
  });
  it("a lost connection can be tried again, also for a picture", async () => {
    down = true;
    await openRun();
    expect(screen.texts()).toContain(t("keptMedia.error"));
    down = false;
    await press("Try again: Picture · Make the post");
    expect(images()).toHaveLength(1);
  });
  it("opens no file of another type, and none that is not what the run says", async () => {
    kept.pic1 = { type: "text/html" };
    kept.snd1 = { type: TYPES.vid! };
    await openRun();
    await press(LISTEN);
    expect(screen.texts().filter(line => line === t("keptMedia.error"))).toHaveLength(2);
    expect(images()).toHaveLength(0);
    expect(videos()).toHaveLength(0);
    expect(filesNow()).toEqual([]);
  });
  it("a picture the phone cannot draw and a player that fails say so", async () => {
    await openRun();
    await press(LISTEN);
    images()[0]!.props.onError();
    native.players[0]!.status.forEach(heard => heard({ status: "error" }));
    await screen.settle();
    expect(screen.texts().filter(line => line === t("keptMedia.error"))).toHaveLength(2);
  });
  it("a file that cannot be written leaves nothing behind", async () => {
    native.writeFails = true;
    await openRun();
    expect(screen.texts()).toContain(t("keptMedia.error"));
    expect(filesNow()).toEqual([]);
  });
  const hold = (id: string) => {
    let release = () => {};
    const wait = new Promise<void>(done => { release = done; });
    native.held = { id, release, wait };
  };
  it.each(["another screen", "another app"])("does not start behind %s when the file arrives late", async gone => {
    await openRun();
    hold("snd1");
    await press(LISTEN);
    if (gone === "another screen") { native.focused = false; native.blur.forEach(heard => heard()); } else native.app = "background";
    native.held!.release();
    await screen.settle(); await screen.settle();
    expect(videos()).toHaveLength(1);
    expect(native.players.map(p => p.playing)).toEqual([false]);
  });
  it("one that starts stops the other", async () => {
    await openRun();
    await press(LISTEN);
    await press(WATCH);
    expect(native.players.map(p => p.playing)).toEqual([false, true]);
    // Started again with the player's own button.
    native.players[0]!.playing = true;
    native.players[0]!.changed.forEach(heard => heard({ isPlaying: true }));
    expect(native.players.map(p => p.playing)).toEqual([true, false]);
  });
  it("the sound box can grow for very large text until the player is there", async () => {
    await openRun();
    const sound = () => (boxes()[1]!.children[1] as any).props.style;
    expect([sound().minHeight, sound().height]).toEqual([132, undefined]);
    await press(LISTEN);
    expect(sound().height).toBe(132);
  });
  it("pauses when another screen comes over it", async () => {
    await openRun();
    await press(LISTEN);
    native.blur.forEach(heard => heard());
    expect(native.players[0]!.playing).toBe(false);
  });
  it("keeps no file after the screen is left", async () => {
    await openRun();
    await press(WATCH);
    expect(filesNow()).toHaveLength(2);
    screen.unmount();
    expect(filesNow()).toEqual([]);
  });
  it("keeps no file of another account, and asks again as the new one", async () => {
    await mount(() => createElement(KeptMediaBox, { id: "pic1" }));
    const first = filesNow();
    signIn("session-B", "tenant-B");
    await screen.settle(); await screen.settle();
    expect(filesNow()).toHaveLength(1);
    expect(filesNow()).not.toEqual(first);
    useAppStore.getState().clearAuth();
    await screen.settle();
    expect(filesNow()).toEqual([]);
  });
  it("is read also while AI requests are blocked", async () => {
    setOfflineModeAccessor(() => true);
    await openRun();
    expect(images()).toHaveLength(1);
  });
});

const approval = (artifact: Record<string, unknown> | null): any => ({
  id: "approval-1", type: "ACTION", status: "PENDING", description: "Post it", createdAt: "2026-12-31T08:00:00.000Z", costUsd: 0,
  details: { dataTransferStructured: { kind: "input_fields", fields: ["content", "mediaId"] } }, artifact,
});
const post = { kind: "social_post", body: "Invented words", source: "action", shows: ["content"], mediaId: "pic1" };
const card = (a: any) => mount(() => createElement(ApprovalCard as any, { approval: a, kind: "decide", showActions: true, disabled: false, onOpen: () => {}, onDecide: () => {} }));

describe("an approval", () => {
  it("shows the picture that goes with it, above the buttons, in room that is there from the start", async () => {
    await card(approval(post));
    expect(images().map(n => n.props.accessibilityLabel)).toEqual(["Picture"]);
    expect(screen.texts()).toContain(t("keptMedia.attached"));
    // The picture stands before the first of the two answers.
    const drawn = screen.all();
    const labels = drawn.map(n => (n.type === "Button" || n.type === "Pressable" ? String(n.props.accessibilityLabel ?? "") : ""));
    const approve = drawn.findIndex(n => n.type === "Pressable" && n.children.some(function has(c: any): boolean { return typeof c === "string" ? c === t("approvals.approve") : c.children.some(has); }));
    expect(approve, labels.filter(Boolean).join()).toBeGreaterThan(-1);
    expect(drawn.findIndex(n => n.type === "Image")).toBeLessThan(approve);
    expect((boxes()[0]!.children[1] as any).props.style.height).toBe(260);
  });
  it("shows a finished video, which waits for its own press to play", async () => {
    await card(approval({ ...post, mediaId: "vid1" }));
    expect(videos().map(n => n.props.accessibilityLabel)).toEqual(["Video"]);
    expect(native.players[0]!.playing).toBe(false);
  });
  it("no longer names the file among the values that are not shown", () => {
    expect(hiddenFields(approval(post))).toBeNull();
    expect(hiddenFields(approval({ ...post, mediaId: undefined }))).toEqual({ names: "mediaId", more: 0 });
    expect(hiddenFields(approval({ ...post, mediaId: "../x" }))).toEqual({ names: "mediaId", more: 0 });
    expect(hiddenFields(approval({ ...post, guessed: true }))).toEqual({ names: "content, mediaId", more: 0 });
  });
  it.each([[null], [{ ...post, guessed: true }], [{ ...post, source: "draft" }], [{ ...post, mediaId: undefined }]])("draws nothing that is not tied to it", async artifact => {
    await card(approval(artifact));
    expect(boxes()).toHaveLength(0);
    expect(asked).toEqual([]);
  });
});

const draft = (id: string, status: string, mediaId?: string) => ({ id, companyId: "company-1", type: "SOCIAL_POST", channel: "x", title: "Invented",
  content: { body: "Invented words", ...(mediaId ? { mediaId } : {}) }, status, createdAt: "2026-12-31T08:00:00.000Z" });

describe("a draft", () => {
  it("a waiting one shows its file by itself, an answered one on a press; one without shows nothing", async () => {
    drafts = [draft("d1", "PENDING", "pic1"), draft("d2", "APPROVED", "vid1"), draft("d3", "PENDING")];
    await mount(() => createElement(DraftsScreen));
    expect(asked).toEqual(["pic1"]);
    expect(boxes()).toHaveLength(2);
    await press(`Watch: ${t("keptMedia.attached")}`);
    expect(videos()).toHaveLength(1);
    expect(native.players[0]!.playing).toBe(true);
  });
  it("keeps its picture when it is answered meanwhile", async () => {
    let onPress = false;
    await mount(() => createElement(KeptMediaBox, { id: "pic1", onPress }));
    onPress = true;
    await screen.settle();
    expect(images()).toHaveLength(1);
  });
});

describe("the parts", () => {
  it("takes only an id that can be one, and only the three types", () => {
    for (const bad of [null, {}, { mediaId: 1 }, { mediaId: "" }, { mediaId: "a/b" }, { mediaId: "a".repeat(65) }, "pic1"]) expect(mediaIdOf(bad)).toBeNull();
    expect(mediaIdOf({ mediaId: "abc123" })).toBe("abc123");
    expect(fileType(" VIDEO/MP4 ; x=1")?.ending).toBe("mp4");
    for (const bad of [null, "", "image/png", "toString", "constructor"]) expect(fileType(bad)).toBeNull();
    // The same file named again (a post that takes it) stays with the step that made it.
    const again = { ...step(call("generate_image", "pic1")), name: "Later" };
    expect(keptMedia({ steps: [step(call("toString", "pic1"), call("generate_image", "pic1")), again] }).map(f => f.step)).toEqual(["Make the post"]);
  });
  it("empties the folder of files when the app starts", () => {
    writeKeptMedia(new Uint8Array([1]), "jpg");
    cleanKeptMedia();
    expect(filesNow()).toEqual([]);
    expect(() => cleanKeptMedia()).not.toThrow();
  });
  it.each([
    [{ reason: "TOO_LARGE" }, "keptMedia.tooLarge"],
    [{ reason: "SOMETHING_ELSE" }, "keptMedia.failed"],
    [{ reason: { text: "TOO_LARGE" } }, "keptMedia.failed"],
    [null, "keptMedia.failed"],
  ])("a video that will not come, with details %j, says so", async (details, words) => {
    kept.vid1 = { type: TYPES.vid!, fails: [410, "MEDIA_FAILED"], details };
    await openRun();
    await press(WATCH);
    expect(screen.texts()).toContain(t(words));
    expect(screen.texts()).not.toContain("Look again");
    expect(videos()).toEqual([]);
  });
  it("the reason counts only beside the answer that the file will not come", async () => {
    kept.vid1 = { type: TYPES.vid!, fails: [409, "MEDIA_NOT_READY"], details: { reason: "TOO_LARGE" } };
    await openRun();
    await press(WATCH);
    expect(screen.texts()).toContain(t("keptMedia.making"));
    expect(screen.texts()).not.toContain(t("keptMedia.tooLarge"));
  });
  it("has its words in every language", () => {
    const before = getLocale();
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      for (const key of ["title", "note", "picture", "sound", "video", "attached", "until", "listen", "watch", "look", "again", "loading", "making", "failed", "tooLarge", "gone", "error"]) {
        expect(t(`keptMedia.${key}`), `${locale} ${key}`).not.toBe(`keptMedia.${key}`);
      }
      expect(t("keptMedia.until", { date: "D" })).toContain("D");
    }
    setLocale(before, { persist: false });
  });
});
