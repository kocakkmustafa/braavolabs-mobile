import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// EK1-06: the real screen, step, api client and store, from the presses to the requests. The server, the native store and
// the pairing are synthetic. Not a device test.
const ui = vi.hoisted(() => {
  process.env.EXPO_PUBLIC_PHONE_PROOF = "1";
  return { alert: vi.fn(), redirect: "", session: null as any, keys: new Map<string, any>(), bridge: {} as any };
});
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  NativeModules: { BraavoInstallationKey: ui.bridge }, Alert: { alert: ui.alert },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => ({ Redirect: ({ href }: { href: string }) => { ui.redirect = href; return null; } }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, randomUUID: () => randomUUID(),
  digestStringAsync: async (_: string, s: string) => createHash("sha256").update(s).digest("hex") }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
vi.mock("./notifications", () => ({ setBeforeLogout: vi.fn() }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => ui.session }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: ({ title }: { title: string }) => createElement("Text", {}, title) }));

import { readFileSync } from "node:fs";
import ModelsPerAppScreen from "../app/settings/models-per-app";
import { phoneInstallation, relayKeyCounted } from "../components/PhoneInstallation";
import { PhoneProofStep } from "../components/PhoneProofStep";
import { RunChat } from "../components/RunChat";
import { SealedCompanionCard } from "../components/SealedCompanionCard";
import { errorMessage, messageForApiStatus, setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { connectPhoneText, PHONE_PROOF_COPY, phoneProofText as say } from "./phoneProofCopy";
import { ChatEditor, chatLabels } from "./run-chat";
import { mountScreen } from "./screenMount";
import { StopNotAsked } from "./stopSigner";
import { useAppStore } from "./store";

const AT = "2026-12-23T08:00:00.000Z";
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const access = () => ["h", Buffer.from(JSON.stringify({ pushSessionId: randomUUID() })).toString("base64url"), "s"].join(".");
let installations: any[], grants: any[], lists: any, change: any, catalog: any, sent: { method: string; path: string; body: any; proof?: string }[];
let screen: ReturnType<typeof mountScreen>, confirm: ReturnType<typeof vi.fn>;

Object.assign(ui.bridge, {
  read: (a: string, t: string, u: string, done: any) => done(ui.keys.has(a + t + u) ? "x" : null),
  create: (a: string, t: string, u: string, _k: string, done: any) => {
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    ui.keys.set(a + t + u, pair.privateKey);
    const { x, y } = pair.publicKey.export({ format: "jwk" });
    done("04" + Buffer.from(x!, "base64url").toString("hex") + Buffer.from(y!, "base64url").toString("hex"));
  },
  sign: (a: string, t: string, u: string, input: string, done: any) => {
    const k: KeyObject | undefined = ui.keys.get(a + t + u);
    done(k ? sign("sha256", Buffer.from(input), { key: k, dsaEncoding: "ieee-p1363" }).toString("base64url") : null);
  },
  remove: (a: string, t: string, u: string, done: any) => { ui.keys.delete(a + t + u); done(true); },
});

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth(access(), "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  installations = [{ applicationId: "device:d1", app: "desktop", name: "Studio", enrolledAt: AT }]; grants = [];
  lists = change = catalog = null; sent = []; ui.redirect = ""; ui.session = null;
  ui.alert.mockReset();
  confirm = vi.fn(async () => "A".repeat(86));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, ""), method = init.method ?? "GET";
    if (method === "GET") {
      if (path === "/media/catalog") return catalog ?? reply({ providers: [], models: { image: [{ model: "fal-ai/flux/dev" }], tts: {} } });
      return lists?.() ?? reply(path.endsWith("/installations") ? { installations } : { grants });
    }
    const body = init.body ? JSON.parse(init.body) : null;
    sent.push({ method, path, body, proof: init.headers["x-braavo-caller"] });
    if (change) return change();
    if (path === "/media/phone-installations") {
      installations.push({ applicationId: "phone:" + body.installationId, app: "phone", name: null, enrolledAt: AT });
      return reply({ installationId: body.installationId, keyId: body.keyId }, 201);
    }
    if (method === "POST") { grants.push({ id: "g1", userId: "A", voice: null, ...body, grantedAt: AT }); return reply(grants.at(-1), 201); }
    if (path.startsWith("/media/caller-grants/")) { grants = []; return reply(null, 204); }
    installations = installations.filter(i => !path.endsWith(i.applicationId.slice(6)));
    return reply({ status: "revoked" });
  }));
});
afterEach(async () => { screen?.unmount(); useAppStore.getState().clearAuth(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const pair = () => {
  const { userId, tenantId, generation } = { userId: "A", tenantId: "tenant-A", generation: useAppStore.getState().sessionGeneration };
  const life = new AbortController();
  ui.session = { userId, tenantId, generation, signal: life.signal, enrolled: () => true, active: () => true, handle: () => null,
    credential: () => ({ deviceId: "phone:" + "c".repeat(32), keyId: "key:" + "c".repeat(32) }), confirmInstallation: confirm };
};
const open = async () => { screen = mountScreen(() => createElement(ModelsPerAppScreen)); await screen.settle(); };
const press = async (label: string) => { screen.press(label); await screen.settle(); };
const shown = () => screen.texts().join("\n");
const question = () => ui.alert.mock.calls.at(-1)!;
const agree = async () => { question()[2][1].onPress(); await screen.settle(); };
const type = async (label: string, value: string) => {
  screen.all().find(n => n.type === "TextInput" && n.props.accessibilityLabel === label)!.props.onChangeText(value);
  await screen.settle();
};

describe("the step on this phone", () => {
  it("says how to connect without a pairing, and stays away from the devices list until it can be taken", async () => {
    await open();
    expect(shown()).toContain(say("how"));
    expect(screen.button(say("ask"))).toBeUndefined();
    screen.unmount();
    screen = mountScreen(() => createElement(PhoneProofStep, { quiet: true }));
    expect(screen.all()).toEqual([]);
  });

  // ONY-15: the companion screen sends the person to this step, so it says the words that stand on its button.
  it.each([["with the proof of requests", "1"], ["for sealed sessions alone", "0"]])("is named by its own button on the companion screen, %s", async (_, proof) => {
    vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", proof);
    pair();
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      screen = mountScreen(() => createElement(PhoneProofStep, { quiet: true }));
      const [button, ...more] = screen.all().filter(n => n.type === "Pressable").map(n => n.props.accessibilityLabel);
      expect(more, locale).toEqual([]);
      expect(button, locale).toBe(say(proof === "1" ? "ask" : "sealedAsk"));
      screen.unmount();
      screen = mountScreen(() => createElement(SealedCompanionCard, { view: { step: "noPhone" }, companion: {} as never }));
      expect(shown(), locale).toContain(button);
      expect(shown(), locale).not.toContain("{");
      screen.unmount();
    }
  });

  it("offers the step again when the sealed session says the server does not count this phone", async () => {
    pair();
    await open();
    await press(say("ask"));
    const kid = `phone.${phoneInstallation!.held()}.${randomUUID()}`;
    relayKeyCounted(kid, false);
    await screen.settle();
    expect(screen.button(say("ask"))).toBeDefined();
    await press(say("reload")); // the list still names it, but the session does not count it
    expect(screen.button(say("ask"))).toBeDefined();
    relayKeyCounted(kid, true);
    await screen.settle();
    expect(shown()).toContain(say("on"));
  });

  it("offers the step again when the server refuses this phone and cannot name it", async () => {
    pair();
    await open();
    await press(say("ask"));
    const proof = `1.phone.${phoneInstallation!.held()}.k.r.1.s`;
    phoneInstallation!.refusedProof(proof);
    await screen.settle();
    expect(screen.button(say("ask"))).toBeDefined();
    await press(say("reload")); // the list names it: it stands
    expect(shown()).toContain(say("on"));
    lists = () => reply({ error: "Not found" }, 404);
    phoneInstallation!.refusedProof(proof);
    await press(say("reload"));
    expect(shown()).toContain(say("askNote"));
    expect(phoneInstallation!.held()).not.toBeNull();
  });

  it("asks once, then shows this phone in the list, signs its next change, and is removed for good after the question", async () => {
    pair();
    await open();
    expect(shown()).toContain(say("askNote"));
    await press(say("ask"));
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.any(String), say("ask"), expect.anything());
    expect(shown()).toContain(say("on"));
    expect(shown()).toContain(say("thisPhone"));
    const id = phoneInstallation!.current()!;
    await press(`${say("remove")}: ${say("thisPhone")}`);
    expect(question().slice(0, 2)).toEqual(["Remove This phone?", say("removeHow")]);
    expect(sent).toHaveLength(1);
    await agree();
    expect(sent.at(-1)).toMatchObject({ method: "DELETE", path: "/media/phone-installations/" + id });
    expect(sent.at(-1)!.proof).toMatch(new RegExp(`^1\\.phone\\.${id}\\.`));
    expect(phoneInstallation!.current()).toBeNull();
    expect(ui.keys.size).toBe(0);
    expect(shown()).toContain(say("removed"));
  });

  it("tells a question that never came from a failure, and can start again", async () => {
    pair();
    await open();
    confirm.mockRejectedValueOnce(new StopNotAsked("Not asked"));
    await press(say("ask"));
    expect(shown()).toContain(say("notAsked"));
    confirm.mockRejectedValueOnce(new Error("denied"));
    await press(say("ask"));
    expect(shown()).toContain(say("failed"));
    expect(sent).toEqual([]);
    await press(say("ask"));
    expect(shown()).toContain(say("on"));
  });

  it("stops saying so when the list no longer has this phone", async () => {
    pair();
    await open();
    await press(say("ask"));
    installations = [];
    await press(say("reload"));
    expect(phoneInstallation!.current()).toBeNull();
    expect(ui.keys.size).toBe(0);
  });
});

describe("the models of each app", () => {
  it("shows loading, nothing yet, a failure with a way back, and a server without it", async () => {
    installations = [];
    screen = mountScreen(() => createElement(ModelsPerAppScreen));
    expect(shown()).toContain(say("loading"));
    await screen.settle();
    expect(shown()).toContain(say("noApps"));
    expect(screen.button(say("add"))).toBeUndefined();
    lists = () => reply({ installations: "no" });
    await press(say("reload"));
    expect(shown()).toContain(say("error"));
    lists = () => reply({ error: "Not found" }, 404);
    await press(say("reload"));
    expect(shown()).toContain(say("off"));
    lists = null;
    await press(say("reload"));
    expect(shown()).toContain(say("noApps"));
  });

  it("allows a picture model from the catalog and takes it back only after the final question", async () => {
    await open();
    expect(shown()).toContain(say("none"));
    await press(say("add"));
    expect(() => screen.press(say("allow"))).toThrow(/disabled/);
    await press("fal-ai/flux/dev"); await press(say("allow"));
    expect(sent).toEqual([{ method: "POST", path: "/media/caller-grants", proof: undefined,
      body: { applicationId: "device:d1", operation: "media.generate", provider: "FAL", model: "fal-ai/flux/dev" } }]);
    expect(shown()).toContain(say("added"));
    expect(shown()).toContain("fal.ai · fal-ai/flux/dev");
    await press(`${say("revoke")}: fal.ai fal-ai/flux/dev, Studio`);
    expect(question().slice(0, 2)).toEqual(["Take back fal-ai/flux/dev for Studio?", say("revokeHow")]);
    expect(sent).toHaveLength(1);
    await agree();
    expect(sent.at(-1)).toMatchObject({ method: "DELETE", path: "/media/caller-grants/g1" });
    expect(shown()).toContain(say("revoked"));
  });

  it("sends a voice with ElevenLabs, and the voice as the model with Google", async () => {
    await open();
    await press(say("add")); await press("ElevenLabs");
    await type(say("model"), "eleven_v3"); await type(say("voice"), "a voice");
    expect(() => screen.press(say("allow"))).toThrow(/disabled/);
    await type(say("voice"), "Rachel"); await press(say("allow"));
    expect(sent.at(-1)!.body).toEqual({ applicationId: "device:d1", operation: "media.generate", provider: "ELEVENLABS", model: "eleven_v3", voice: "Rachel" });
    await press(say("add")); await press("Google");
    await type(say("voice"), "tr-TR-Standard-A"); await press(say("allow"));
    expect(sent.at(-1)!.body).toMatchObject({ provider: "GOOGLE_TTS", model: "tr-TR-Standard-A", voice: "tr-TR-Standard-A" });
  });

  it.each([[409, "CALLER_GRANT_EXISTS", "exists"], [409, "CALLER_GRANT_LIMIT", "limit"], [404, undefined, "gone"], [400, undefined, "refused"], [503, undefined, "unclear"]] as const)(
    "says what a %s %s means and keeps what was chosen", async (status, code, key) => {
      await open();
      await press(say("add")); await press("fal-ai/flux/dev");
      change = () => reply({ error: "x", code }, status);
      await press(say("allow"));
      expect(shown()).toContain(say(key));
      expect(sent).toHaveLength(1);
      expect(screen.button("fal-ai/flux/dev")!.props.accessibilityState.checked).toBe(true);
    });

  const noProof = () => reply({ error: "Caller identity required", code: "CALLER_IDENTITY_REQUIRED" }, 403);
  const connectFirst = () => say("connectFirst", { screen: say("title") });
  const refusedChange = "The server refused the change. Nothing was saved.";

  // The one text of chat, run chat, the company builder, Telegram and every other screen for that answer.
  it("tells a phone that holds its key that it was refused, and one without a key to connect first", async () => {
    pair();
    await open();
    expect(connectPhoneText("CALLER_IDENTITY_REQUIRED")).toBe(connectFirst());
    await press(say("ask"));
    expect(connectPhoneText("CALLER_IDENTITY_REQUIRED")).toBe(refusedChange);
    phoneInstallation!.refusedProof(`1.phone.${phoneInstallation!.held()}.k.r.1.s`);
    expect(connectPhoneText("CALLER_IDENTITY_REQUIRED")).toBe(refusedChange);
    expect(connectPhoneText("OTHER")).toBeNull();
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      expect(connectPhoneText("CALLER_IDENTITY_REQUIRED"), locale).toBe(t("digest.err.generic"));
    }
  });

  it.each([false, true])("names a refused run chat by what this phone holds (holds its key: %s)", async holds => {
    pair();
    await open();
    if (holds) await press(say("ask"));
    screen.unmount();
    lists = noProof;
    screen = mountScreen(() => createElement(RunChat, { id: "job", eligible: () => true }));
    await press(chatLabels().open);
    expect(shown()).toContain(holds ? refusedChange : connectFirst());
  });

  it("says to connect this phone first when allowing a model wants its proof, in every language", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      await open();
      await press(say("add")); await press("fal-ai/flux/dev");
      change = noProof;
      await press(say("allow"));
      expect(shown(), locale).toContain(connectFirst());
      expect(shown(), locale).not.toContain(say("refused"));
      expect(shown(), locale).not.toContain("{screen}");
      expect(screen.button("fal-ai/flux/dev")!.props.accessibilityState.checked, locale).toBe(true);
      screen.unmount(); change = null;
    }
  });

  it.each([[noProof, "connect"], [() => reply({ error: "Not allowed" }, 403), "other"],
    [() => reply({ error: "Grant not found" }, 404), "gone"]] as const)(
    "says why a permission was not taken back (%#)", async (answer, why) => {
      grants = [{ id: "g1", userId: "A", applicationId: "device:d1", operation: "media.generate", provider: "FAL", model: "fal-ai/flux/dev", voice: null, grantedAt: AT }];
      await open();
      await press(`${say("revoke")}: fal.ai fal-ai/flux/dev, Studio`);
      change = answer;
      await agree();
      expect(shown()).toContain(why === "connect" ? connectFirst() : say(why === "gone" ? "revoked" : "unclear"));
      if (why !== "gone") expect(shown()).not.toContain(say("revoked"));
      expect(shown()).toContain("fal.ai · fal-ai/flux/dev");
    });

  it("drops the connect sentence once this phone is connected", async () => {
    pair();
    await open();
    await press(say("add")); await press("fal-ai/flux/dev");
    change = noProof;
    await press(say("allow"));
    expect(shown()).toContain(connectFirst());
    change = null;
    await press(say("ask"));
    expect(shown()).toContain(say("on"));
    expect(shown()).not.toContain(connectFirst());
    expect(shown()).not.toContain(refusedChange);
    await press(say("allow"));
    expect(shown()).toContain(say("added"));
  });

  it.each([["sent", true], ["not signed", false]])("does not ask a connected phone to connect, with a proof %s", async (_, signs) => {
    grants = [{ id: "g1", userId: "A", applicationId: "device:d1", operation: "media.generate", provider: "ELEVENLABS", model: "eleven_v3", voice: "Rachel", grantedAt: AT }];
    pair();
    await open();
    await press(say("ask"));
    const sign = ui.bridge.sign;
    if (!signs) ui.bridge.sign = (...args: any[]) => args.at(-1)(null);
    try {
      change = noProof;
      await press(say("add")); await press("fal-ai/flux/dev"); await press(say("allow"));
      expect(!!sent.at(-1)!.proof).toBe(signs);
      for (const step of ["add", "revoke"]) {
        if (step === "revoke") { await press(`${say("revoke")}: ElevenLabs eleven_v3 Rachel, Studio`); await agree(); }
        expect(shown(), step).toContain(refusedChange);
        expect(shown(), step).not.toContain(connectFirst());
        expect(shown(), step).toContain(say("on"));
      }
    } finally { ui.bridge.sign = sign; }
  });

  it("asks to connect again when the list no longer has the phone whose proof was refused", async () => {
    pair();
    await open();
    await press(say("ask"));
    change = () => { installations = installations.filter(i => i.app !== "phone"); return noProof(); };
    await press(say("add")); await press("fal-ai/flux/dev"); await press(say("allow"));
    expect(shown()).toContain(connectFirst());
    expect(shown()).not.toContain(refusedChange);
  });

  it("does not ask to connect when the answer comes after the phone was connected", async () => {
    pair();
    await open();
    await press(say("add")); await press("fal-ai/flux/dev");
    let answer!: (r: Response) => void;
    change = () => new Promise<Response>(done => { answer = done; });
    await press(say("allow"));
    change = null;
    await press(say("ask"));
    expect(shown()).toContain(say("on"));
    answer(noProof());
    await screen.settle();
    expect(shown()).toContain(refusedChange);
    expect(shown()).not.toContain(connectFirst());
  });

  it("shows an owner the permissions of others, and reads the catalog again after a failure", async () => {
    grants = [{ id: "g9", userId: "B", applicationId: "executor:x", operation: "media.generate", provider: "ELEVENLABS", model: "eleven_v3", voice: "Rachel", grantedAt: AT }];
    catalog = reply({ error: "x" }, 500);
    await open();
    expect(shown()).toContain(say("others"));
    expect(shown()).toContain("Rachel");
    await press(say("add"));
    expect(shown()).toContain(say("noModels"));
    catalog = null;
    screen.all().filter(n => n.type === "Pressable" && n.props.accessibilityLabel === say("reload"))[0].props.onPress();
    await screen.settle();
    expect(screen.button("fal-ai/flux/dev")).toBeDefined();
  });

  it("names every control for a screen reader", async () => {
    pair(); await open(); await press(say("add"));
    for (const n of screen.all().filter(n => n.type === "Pressable" || n.type === "TextInput")) expect(n.props.accessibilityLabel).toBeTruthy();
  });
});

describe("a request that the server refused for want of a proof", () => {
  const refused = { status: 403, code: "CALLER_IDENTITY_REQUIRED" };
  it("says how to connect this phone, only with the switch on and only for that code", async () => {
    expect(errorMessage(refused)).toBe(`Not sent: this phone must be connected first. Open Settings, then ${say("title")}, and follow the step there.`);
    expect(errorMessage({ status: 403, code: "OTHER" })).toBe(messageForApiStatus(403));
    const save = vi.fn(async () => { throw refused; });
    const editor = new ChatEditor({ page: async () => ({ messages: [], next: undefined }), latest: async () => null, save } as any, chatLabels(),
      e => connectPhoneText((e as { code?: unknown }).code));
    editor.select({ id: "m1", content: "a", revision: 1, role: "user", mine: true }); editor.setDraft("b");
    await editor.act("save");
    expect(editor.status).toBe(errorMessage(refused));
    expect(save).toHaveBeenCalledTimes(1);
    vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "0");
    expect(errorMessage(refused)).toBe(messageForApiStatus(403));
  });

  it("reaches the chat, the run chat and the company builder", () => {
    for (const file of ["app/chat/index.tsx", "components/RunChat.tsx", "components/CompanyBuilder.tsx"]) expect(readFileSync(file, "utf8")).toContain("connectPhoneText(");
  });
});

it("with the switch off there is no screen, no step and no native call", async () => {
  vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "0");
  await open();
  expect(ui.redirect).toBe("/settings");
  vi.resetModules();
  const off = await import("../components/PhoneInstallation");
  expect(off.phoneInstallation).toBeNull();
});

it("with sealed sessions alone the step and the key are there, but no request carries a proof", async () => {
  vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "0");
  vi.stubEnv("EXPO_PUBLIC_SEALED_RELAY", "1");
  vi.resetModules();
  const api = await import("./api"), signer = vi.spyOn(api, "setCallerSigner");
  const { setBeforeLogout } = await import("./notifications");
  vi.mocked(setBeforeLogout).mockClear();
  const only = await import("../components/PhoneInstallation");
  expect(only.phoneInstallation).not.toBeNull();
  expect(await only.relayKey()).toBeNull(); // nobody has taken the step yet
  expect(signer).not.toHaveBeenCalled();
  expect(setBeforeLogout).toHaveBeenCalledWith(only.phoneInstallation!.signOut); // signing out still ends the key first
  vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
  vi.resetModules();
  expect((await import("../components/PhoneInstallation")).phoneInstallation).toBeNull();
});

it("with sealed sessions alone the screen lists only the phones, says what the step is for, and removes a lost one", async () => {
  vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "0");
  vi.stubEnv("EXPO_PUBLIC_SEALED_RELAY", "1");
  const lost = randomUUID();
  installations.push({ applicationId: "phone:" + lost, app: "phone", name: null, enrolledAt: AT });
  pair();
  const read = vi.mocked(fetch);
  await open();
  expect(read.mock.calls.map(([url]) => String(url)).filter(url => url.endsWith("/media/caller-grants"))).toEqual([]);
  expect(shown()).toContain(say("phones"));
  expect(shown()).toContain(say("sealedNote"));
  expect(shown()).not.toContain("Studio");
  for (const key of ["title", "intro", "none", "askNote"] as const) expect(shown()).not.toContain(say(key));
  expect(screen.button(say("sealedAsk"))).toBeDefined();
  const remove = screen.all().find(n => String(n.props.accessibilityLabel ?? "").startsWith(say("remove")))!;
  await press(remove.props.accessibilityLabel);
  expect(question()[1]).toBe(say("removePhoneHow"));
  await agree();
  expect(sent.map(s => [s.method, s.path])).toEqual([["DELETE", "/media/phone-installations/" + lost]]);
  expect(shown()).toContain(say("noPhones"));
});

it("has every text in every language, with the same places to fill", () => {
  const places = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  expect(Object.keys(PHONE_PROOF_COPY).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    const copy = PHONE_PROOF_COPY[locale];
    expect(Object.keys(copy).sort()).toEqual(Object.keys(PHONE_PROOF_COPY.en).sort());
    for (const [key, text] of Object.entries(copy)) {
      expect(text.trim()).not.toBe("");
      expect(places(text), `${locale} ${key}`).toEqual(places(PHONE_PROOF_COPY.en[key as keyof typeof copy]));
    }
  }
});
