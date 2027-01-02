import { beforeEach, expect, it, vi } from "vitest";
import { advanceBuilder } from "./companyBuilder";
import { apiFetch } from "./api";

vi.mock("./api", () => ({ apiFetch: vi.fn() }));
// For the real words of a refused request.
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} } }));
vi.mock("expo-localization", () => ({ getLocales: () => [] }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
const send = vi.mocked(apiFetch);
const sessionId = "build_11111111-2222-4333-a444-555555555555";
const path = "/companies/build/" + sessionId;
const current = () => true;
const preview = {
  pattern: "30 3 * * *", timeZone: "Europe/Istanbul",
  nextFireAt: "2099-01-02T00:30:00.000Z", nextFireLocal: "2099-01-02 03:30:00",
};
const steps = [
  { order: 2, name: "Publish", agentRole: "editor" },
  { order: 1, name: "Research", agentRole: "reporter" },
];
const job = { steps, name: "News", trigger: "SCHEDULED", schedule: preview.pattern, schedulePreview: preview };
const spec = { name: "Paper", description: "News", agents: [], pipelines: [job] };
const ready = { sessionId, turn: 2, status: "ready" as const, companySpec: spec };
const confirm = () => advanceBuilder("token", "", current, ready);
beforeEach(() => { send.mockReset(); });

it("separates description, clarification, reviewed readback and explicit creation", async () => {
  send.mockResolvedValueOnce({ sessionId, turn: 1, status: "clarifying", message: "When?" })
    .mockResolvedValueOnce(ready).mockResolvedValueOnce(ready)
    .mockResolvedValueOnce({ sessionId, status: "created", companyId: "ok" });
  const question = await advanceBuilder("token", "Daily news", current);
  const review = await advanceBuilder("token", "03:30", current, question!);
  expect(review).toEqual(ready);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await advanceBuilder("token", "", current, review!)).toBeNull();
  expect(send.mock.calls.map(([url, opts]) => [url, opts?.method ?? "GET", opts?.body])).toEqual([
    ["/companies/build", "POST", '{"description":"Daily news"}'],
    [path + "/answer", "POST", '{"answer":"03:30"}'],
    [path, "GET", undefined], [path + "/confirm", "POST", undefined],
  ]);
});

it.each([undefined, {}, { ...preview, pattern: "0 2 * * *" }, { ...preview, timeZone: "Bad/Zone" },
  { ...preview, nextFireLocal: "2099-01-02 00:30:00" }, { ...preview, nextFireAt: "bad" },
  { ...preview, nextFireAt: "2000-01-02T00:30:00.000Z" }])("blocks any invalid schedule %j", async schedulePreview => {
  send.mockResolvedValueOnce({ ...ready, companySpec: { ...spec, pipelines: [job, { ...job, schedulePreview }] } });
  await expect(advanceBuilder("token", "Daily news", current)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([{ ...ready, turn: 3 }, { ...ready, sessionId: sessionId.replace("1", "2") },
  { ...ready, companySpec: { ...spec, name: "Changed" } }, { ...ready, status: "created" }])(
  "refuses replaced or spent previews", async changed => {
    send.mockResolvedValueOnce(changed);
    await expect(confirm()).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });

it("does not post after leaving the visit", async () => {
  send.mockResolvedValueOnce(ready);
  await expect(advanceBuilder("token", "", vi.fn().mockReturnValueOnce(true).mockReturnValue(false), ready)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([400, 404, 409])("never retries a rejected confirmation (%i)", async status => {
  send.mockResolvedValueOnce(ready).mockRejectedValueOnce({ status });
  await expect(confirm()).rejects.toEqual({ status });
  expect(send).toHaveBeenCalledTimes(2);
});

it("rejects an expired preview before network access", async () => {
  vi.spyOn(Date, "now").mockReturnValueOnce(Date.parse(preview.nextFireAt));
  await expect(confirm()).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

// Execute the real screen component with synthetic hooks and transport.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { builderCopy } from "./companyBuilderCopy";

function screen(phone: unknown = { connectPhoneText: (code: unknown) => code === "CALLER_IDENTITY_REQUIRED" ? "connect" : null }) {
  const code = ts.transpileModule(readFileSync("components/CompanyBuilder.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const state: any[] = [];
  let index = 0;
  let focus: () => () => void;
  let ownerCurrent = true;
  const app = { aiConsentAt: "2026-01-01T00:00:00Z" as string | null, setConsentSheetVisible: vi.fn() };
  const onCreated = vi.fn();
  const jsx = (type: string, props: any) => ({ type, props });
  const modules: Record<string, unknown> = {
    react: {
      useRef(value: unknown) { return state[index++] ??= { current: value }; },
      useState(value: unknown) {
        const i = index++;
        if (!(i in state)) state[i] = value;
        return [state[i], (next: unknown) => { state[i] = next; }];
      },
      useCallback: (fn: unknown) => fn,
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "expo-router": { useFocusEffect: (fn: typeof focus) => { focus = fn; } },
    "react-native": { AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) } },
    "../lib/companyBuilder": { advanceBuilder },
    "../lib/companyBuilderCopy": { builderCopy },
    "../lib/i18n": { useLocale: () => "tr", useT: () => (key: string) => key },
    "../lib/phoneProofCopy": phone,
    "../lib/store": { getAuthSessionSnapshot: () => ({ token: "token" }), isAuthSessionCurrent: () => ownerCurrent, useAppStore: { getState: () => app } },
    "../lib/useKeptText": { useKeptText: () => {} },
    "../lib/useTheme": { useTheme: () => ({ colors: {} }) },
    "./Button": { Button: "Button" },
    "./ExactText": { ExactText: "ExactText", ExactLine: "ExactLine", own: (own: string) => ({ own }), between: (parts: string[], sign: string) => parts.flatMap((part, i) => i ? [{ own: sign }, part] : [part]) },
    "./Input": {},
  };
  const exports: any = {};
  runInNewContext(code, { exports, require: (key: string) => modules[key], process: { env: {} } });
  function render() {
    index = 0;
    const nodes: any[] = [];
    function visit(node: any) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node?.props) return;
      nodes.push(node.props);
      visit(node.props.children);
    }
    visit(exports.CompanyBuilder({ owner: { token: "token" }, onCreated }));
    return nodes;
  }
  const button = (title: string) => render().find(n => n.children === title);
  render();
  const blur = focus!();
  button("Yeni çalışma alanı").onPress();
  render().find(n => n.onChangeText).onChangeText("Daily news");
  return { app, button, render, onCreated, leave: () => { blur(); focus(); }, switchUser: () => { ownerCurrent = false; } };
}

it("renders every server time above confirmation and consumes a stale approval", async () => {
  const ui = screen();
  send.mockResolvedValueOnce(ready).mockResolvedValueOnce(ready).mockRejectedValueOnce({ status: 409 });
  expect(ui.button("Onayla ve oluştur")).toBeUndefined();
  await ui.button("Önizle").onPress();
  const nodes = ui.render();
  const times = nodes.findIndex(n => n.selectable);
  expect(times).toBeGreaterThan(-1);
  expect(times).toBeLessThan(nodes.findIndex(n => n.children === "Onayla ve oluştur"));
  for (const value of Object.values(preview)) expect(nodes[times].children).toContain(value);
  const press = ui.button("Onayla ve oluştur").onPress;
  await Promise.all([press(), press()]);
  expect(send).toHaveBeenCalledTimes(3);
  expect(ui.button("Onayla ve oluştur")).toBeUndefined();
  expect(ui.onCreated).not.toHaveBeenCalled();
});

it("binds the form to the rendered account", async () => {
  const ui = screen();
  ui.switchUser();
  await ui.button("Önizle").onPress();
  expect(send).not.toHaveBeenCalled();
});

it("abandons a pending confirmation across blur and refocus", async () => {
  const ui = screen();
  send.mockResolvedValueOnce(ready).mockResolvedValueOnce(ready);
  await ui.button("Önizle").onPress();
  const pending = ui.button("Onayla ve oluştur").onPress();
  ui.leave();
  await pending;
  expect(send).toHaveBeenCalledTimes(2);
  expect(ui.button("Onayla ve oluştur")).toBeUndefined();
});

it.each(["99 25 * * *", "bad bad bad bad bad", "* * * * */0"])("rejects malformed patterns even when echoed (%s)", async pattern => {
  const invalid = { ...job, schedule: pattern, schedulePreview: { ...preview, pattern } };
  send.mockResolvedValueOnce({ ...ready, companySpec: { ...spec, pipelines: [invalid] } });
  await expect(advanceBuilder("token", "Daily news", current)).rejects.toThrow();
});

it("shows each pipeline in runner order without changing the draft sent for review", async () => {
  const ui = screen();
  const other = { name: "Archive", trigger: "EVENT", steps: [{ order: 1, name: "Save", agentRole: "archivist" }] };
  const saved = { ...ready, companySpec: { ...spec, pipelines: [job, other] } };
  send.mockResolvedValueOnce(structuredClone(saved)).mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ sessionId, status: "created", companyId: "ok" });
  await ui.button("Önizle").onPress();
  const nodes = ui.render();
  const confirmIndex = nodes.findIndex(n => n.children === "Onayla ve oluştur");
  expect(confirmIndex).toBeGreaterThan(0);
  expect(nodes.slice(0, confirmIndex).filter(n => n.selectable).map(n => n.children)).toEqual([expect.stringContaining(preview.pattern)]);
  // Drawn by ExactLine, each on one line: a line break in a name cannot make a step of its own.
  expect(nodes.slice(0, confirmIndex).filter(n => n.parts).map(n => n.parts.map((part: any) => part.own ?? part).join("")).filter(line => /^\d+\. /.test(line))).toEqual([
    "1. Research · reporter", "2. Publish · editor", "1. Save · archivist",
  ]);
  await nodes[confirmIndex].onPress();
  expect(send.mock.calls.map(([url]) => url)).toEqual(["/companies/build", path, path + "/confirm"]);
  expect(ui.onCreated).toHaveBeenCalledTimes(1);
});

it.each([{ name: "Delete" }, { agentRole: "admin" }, { order: 3 }])("stops before POST on a changed step %j", async change => {
  const ui = screen();
  const changed = structuredClone(ready);
  Object.assign(changed.companySpec.pipelines[0].steps[0], change);
  send.mockResolvedValueOnce(ready).mockResolvedValueOnce(changed);
  await ui.button("Önizle").onPress();
  await ui.button("Onayla ve oluştur").onPress();
  expect(send.mock.calls.map(([url]) => url)).toEqual(["/companies/build", path]);
  expect(ui.button("Onayla ve oluştur")).toBeUndefined();
  expect(ui.onCreated).not.toHaveBeenCalled();
});

it.each(["approvals.reject", "common.cancel"])("discards locally on %s", async action => {
  const ui = screen();
  send.mockResolvedValueOnce(ready);
  await ui.button("Önizle").onPress();
  const stale = ui.button("Onayla ve oluştur").onPress;
  ui.button(action).onPress();
  await stale();
  expect(ui.button("Onayla ve oluştur")).toBeUndefined();
  if (action === "common.cancel") ui.button("Yeni çalışma alanı").onPress();
  expect(ui.button("Önizle").disabled).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(ui.onCreated).not.toHaveBeenCalled();
});

it.each([undefined, [], [{ ...steps[0], name: "" }], [{ ...steps[0], agentRole: " " }],
  [{ ...steps[0], order: "2" }]])("blocks incomplete step previews %j", async invalid => {
  send.mockResolvedValueOnce({ ...ready, companySpec: { ...spec, pipelines: [{ ...job, steps: invalid }] } });
  await expect(advanceBuilder("token", "Daily news", current)).rejects.toThrow();
});

it("says how to connect this phone when the server asks for its proof, and does not send again", async () => {
  const ui = screen();
  send.mockRejectedValueOnce({ status: 403, code: "CALLER_IDENTITY_REQUIRED" });
  await ui.button("Önizle").onPress();
  expect(ui.render().find(n => n.accessibilityRole === "alert").children).toBe("connect");
  expect(send).toHaveBeenCalledTimes(1);
});

it("sends nothing without AI consent, asks for it, keeps the text and goes on after a yes", async () => {
  const ui = screen();
  ui.app.aiConsentAt = null;
  await ui.button("Önizle").onPress();
  expect(send).not.toHaveBeenCalled();
  expect(ui.app.setConsentSheetVisible).toHaveBeenCalledWith(true);
  expect(ui.render().find(n => n.onChangeText).value).toBe("Daily news");
  ui.app.aiConsentAt = "2026-01-02T00:00:00Z";
  send.mockResolvedValueOnce(ready);
  await ui.button("Önizle").onPress();
  expect(send).toHaveBeenCalledTimes(1);
});

it("stops between steps when AI consent is withdrawn", async () => {
  const ui = screen();
  send.mockResolvedValueOnce({ sessionId, turn: 1, status: "clarifying", message: "When?" });
  await ui.button("Önizle").onPress();
  ui.render().find(n => n.onChangeText).onChangeText("03:30");
  ui.app.aiConsentAt = null;
  await ui.button("Yanıtla").onPress();
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not confirm when AI consent is withdrawn while the preview is being read again", async () => {
  const ui = screen();
  send.mockResolvedValueOnce(ready).mockImplementationOnce(async () => { ui.app.aiConsentAt = null; return ready; });
  await ui.button("Önizle").onPress();
  await ui.button("Onayla ve oluştur").onPress();
  expect(send.mock.calls.map(([url]) => url)).toEqual(["/companies/build", path]);
  expect(ui.onCreated).not.toHaveBeenCalled();
});

it.each([[null, "Not sent: this phone must be connected first."], ["own", "The server refused the change. Nothing was saved."]] as const)(
  "names a request refused for want of a proof by what this phone holds (%s)", async (held, words) => {
    vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "1");
    const phone = await import("./phoneProofCopy");
    (await import("./i18n")).setLocale("en", { persist: false });
    phone.setHeldPhoneKey(() => held);
    const ui = screen(phone);
    send.mockRejectedValueOnce({ status: 403, code: "CALLER_IDENTITY_REQUIRED" });
    await ui.button("Önizle").onPress();
    expect(JSON.stringify(ui.render())).toContain(words);
    phone.setHeldPhoneKey(() => null);
    vi.unstubAllEnvs();
  });
