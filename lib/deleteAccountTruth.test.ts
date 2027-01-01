import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import PT_BR from "./locales/pt-BR";
import JA from "./locales/ja";
import { DICTIONARY_BINDINGS } from "./testing/localeCatalogues";
import { pluralMessage } from "./localePlural";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";
import { SessionChangedError } from "./api";
import { connectPhoneText } from "./phoneProofCopy";
import { requestRefusal } from "./refusal";

vi.mock("./i18n", () => ({ t: (key: string) => key }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
beforeAll(async () => { await useAppStore.persist.rehydrate(); });

// Reviewed conditional copy is embedded so CI never depends on a scratch file.
// These are source-function tests with native/state/API spies, not erasure tests.
const reviewedCopy = {
  "en": {
    "deleteAccount.warning": "Your user account will be permanently deleted. If you are the last member, your organization and its companies will also be deleted. This action cannot be undone.",
    "deleteAccount.whatErased": "What happens",
    "deleteAccount.bullet1": "Your user record, including sign-in details, and linked device records are deleted.",
    "deleteAccount.bullet2": "If you are the last member, companies and their stored integration credentials, workflow records and organization activity logs are deleted.",
    "deleteAccount.bullet3": "If other members remain, shared workspace data, activity logs that may include account details, and store subscription records stay with the organization."
  },
  "tr": {
    "deleteAccount.warning": "Kullanıcı hesabınız kalıcı olarak silinir. Son üyeyseniz kuruluşunuz ve ona bağlı şirketler de silinir. Bu işlem geri alınamaz.",
    "deleteAccount.whatErased": "Ne olur",
    "deleteAccount.bullet1": "Giriş bilgilerinizi içeren kullanıcı kaydınız ve size bağlı cihaz kayıtları silinir.",
    "deleteAccount.bullet2": "Son üyeyseniz şirketler, bu şirketlerin saklanan entegrasyon kimlik bilgileri, iş akışı kayıtları ve kuruluş etkinlik kayıtları silinir.",
    "deleteAccount.bullet3": "Başka üyeler kalırsa ortak çalışma alanı verileri, hesap ayrıntıları içerebilen etkinlik kayıtları ve mağaza abonelik kayıtları kuruluşta kalır."
  },
  "es-419": {
    "deleteAccount.warning": "Tu cuenta de usuario se eliminará de forma permanente. Si eres el último miembro, también se eliminarán tu organización y sus empresas. Esta acción no se puede deshacer.",
    "deleteAccount.whatErased": "Qué ocurre",
    "deleteAccount.bullet1": "Se eliminan tu registro de usuario, incluidos los datos de inicio de sesión, y los registros de dispositivos vinculados a ti.",
    "deleteAccount.bullet2": "Si eres el último miembro, se eliminan las empresas, sus credenciales de integración almacenadas, los registros de flujos de trabajo y los registros de actividad de la organización.",
    "deleteAccount.bullet3": "Si quedan otros miembros, los datos compartidos del espacio de trabajo, los registros de actividad que pueden incluir datos de la cuenta y los registros de suscripciones de tienda permanecen en la organización."
  },
  "pt-BR": {
    "deleteAccount.warning": "Sua conta de usuário será excluída permanentemente. Se você for o último membro, sua organização e as empresas dela também serão excluídas. Esta ação não pode ser desfeita.",
    "deleteAccount.whatErased": "O que acontece",
    "deleteAccount.bullet1": "Seu registro de usuário, incluindo dados de acesso, e os registros de dispositivos vinculados são excluídos.",
    "deleteAccount.bullet2": "Se você for o último membro, serão excluídas as empresas, suas credenciais de integração armazenadas, os registros dos fluxos de trabalho e os logs de atividade da organização.",
    "deleteAccount.bullet3": "Se outros membros permanecerem, os dados compartilhados do espaço de trabalho, os logs de atividade que podem incluir detalhes da conta e os registros de assinaturas da loja permanecem com a organização."
  },
  "ja": {
    "deleteAccount.warning": "ユーザーアカウントは完全に削除されます。最後のメンバーの場合は、組織とその会社も削除されます。この操作は取り消せません。",
    "deleteAccount.whatErased": "削除による変更",
    "deleteAccount.bullet1": "ログイン情報を含むユーザー記録と、紐づく端末の記録が削除されます。",
    "deleteAccount.bullet2": "最後のメンバーの場合は、会社、保存された連携用の認証情報、ワークフローの記録、組織のアクティビティログが削除されます。",
    "deleteAccount.bullet3": "ほかのメンバーが残る場合、共有ワークスペースのデータ、アカウント情報を含む可能性があるアクティビティログ、ストアのサブスクリプション記録は組織に残ります。"
  },
  "de": {
    "deleteAccount.warning": "Dein Benutzerkonto wird dauerhaft gelöscht. Wenn du das letzte Mitglied bist, werden auch deine Organisation und deren Unternehmen gelöscht. Dieser Vorgang kann nicht rückgängig gemacht werden.",
    "deleteAccount.whatErased": "Was passiert",
    "deleteAccount.bullet1": "Dein Benutzerdatensatz einschließlich der Anmeldedaten sowie die dir zugeordneten Gerätedatensätze werden gelöscht.",
    "deleteAccount.bullet2": "Wenn du das letzte Mitglied bist, werden die Unternehmen, deren gespeicherte Integrations-Zugangsdaten, Workflow-Datensätze und Aktivitätsprotokolle der Organisation gelöscht.",
    "deleteAccount.bullet3": "Wenn andere Mitglieder verbleiben, bleiben gemeinsame Workspace-Daten, Aktivitätsprotokolle, die Kontodetails enthalten können, und Store-Abonnementdatensätze bei der Organisation."
  },
  "fr": {
    "deleteAccount.warning": "Votre compte utilisateur sera définitivement supprimé. Si vous êtes le dernier membre, votre organisation et ses entreprises seront également supprimées. Cette action est irréversible.",
    "deleteAccount.whatErased": "Ce qui se passe",
    "deleteAccount.bullet1": "Votre enregistrement utilisateur, y compris les données de connexion, et les enregistrements d'appareils qui vous sont liés sont supprimés.",
    "deleteAccount.bullet2": "Si vous êtes le dernier membre, les entreprises, leurs identifiants d'intégration enregistrés, les enregistrements de workflows et les journaux d'activité de l'organisation sont supprimés.",
    "deleteAccount.bullet3": "Si d'autres membres restent, les données partagées de l'espace de travail, les journaux d'activité pouvant contenir des détails du compte et les enregistrements d'abonnements de boutique restent au sein de l’organisation."
  },
  "ar": {
    "deleteAccount.warning": "سيُحذف حساب المستخدم الخاص بك نهائيًا. إذا كنت آخر عضو، فستُحذف المؤسسة والشركات التابعة لها أيضًا. لا يمكن التراجع عن هذا الإجراء.",
    "deleteAccount.whatErased": "ما الذي يحدث",
    "deleteAccount.bullet1": "يُحذف سجل المستخدم الخاص بك، بما فيه تفاصيل تسجيل الدخول، وسجلات الأجهزة المرتبطة بك.",
    "deleteAccount.bullet2": "إذا كنت آخر عضو، تُحذف الشركات وبيانات اعتماد التكامل المخزنة الخاصة بها وسجلات تدفقات العمل وسجلات نشاط المؤسسة.",
    "deleteAccount.bullet3": "إذا بقي أعضاء آخرون، تبقى بيانات مساحة العمل المشتركة وسجلات النشاط التي قد تتضمن تفاصيل الحساب وسجلات اشتراكات المتجر لدى المؤسسة."
  }
} as const;

type Locale = keyof typeof reviewedCopy;
type PlatformName = "ios" | "android";
type Props = Record<string, any>;
type ElementNode = { type: string; props: Props; children: unknown[] };
type Translator = {
  t: (key: string, vars?: Record<string, string | number>) => string;
  errorMessage: (error: unknown, fallback?: string) => string;
};
type Options = { confirm?: string; loading?: boolean; error?: string | null; token?: string | null; wait?: Promise<void>; reject?: unknown; appleAccessRemovalRequired?: boolean; appleLinked?: boolean; appleCode?: string | null; meFails?: boolean; changeSessionDuringApple?: boolean };
const locales = Object.keys(reviewedCopy) as Locale[];
const platforms: PlatformName[] = ["ios", "android"];
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const screenSource = read("../app/settings/delete-account.tsx");
const apiSource = read("./api.ts");
const messageSource = read("./i18n.ts");
const parse = (text: string, tsx = false) => ts.createSourceFile(tsx ? "fixture.tsx" : "fixture.ts", text, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const compile = (text: string) => ts.transpileModule(text, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element" },
}).outputText;

function compileScreen(text: string) {
  const file = parse(text, true);
  const components = file.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === "DeleteAccountScreen");
  expect(components).toHaveLength(1);
  return compile(components[0].getText(file));
}
const screenCode = compileScreen(screenSource);
const messages = parse(messageSource);
const variables = new Set(["EN", "TR", "ES", "DE", "FR", "AR", "DICTIONARIES", "STORE_NAME", "STORE_CONSOLE", "PLACEHOLDER_RE"]);
const functions = new Set(["interpolate", "t", "messageForApiStatus", "errorMessage"]);
const declarations = messages.statements.filter(node =>
  ts.isVariableStatement(node)
    ? node.declarationList.declarations.some(declaration => variables.has(declaration.name.getText(messages)))
    : ts.isFunctionDeclaration(node) && functions.has(node.name?.text ?? ""));
expect(declarations).toHaveLength(variables.size + functions.size);
const i18nCode = compile(declarations.map(node => node.getText(messages)).join("\n"));

function translations(locale: Locale, os: PlatformName): Translator {
  const context = { exports: {} as Translator, Platform: { OS: os }, activeLocale: locale, pluralMessage, connectPhoneText, requestRefusal, ...DICTIONARY_BINDINGS };
  runInNewContext(i18nCode, context, { timeout: 1000 });
  return context.exports;
}
function nodes(tree: unknown): ElementNode[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("type" in tree)) return [];
  const node = tree as ElementNode;
  return [node, ...node.children.flatMap(nodes)];
}
const textLabels = (all: ElementNode[]) => all.filter(node => node.type === "Text")
  .map(node => node.children.filter(child => typeof child === "string").join(""));

function harness(locale: Locale = "en", os: PlatformName = "ios", options: Options = {}, code = screenCode) {
  const actual = translations(locale, os);
  const token = options.token === undefined ? "synthetic-test-token" : options.token;
  if (token) useAppStore.getState().setAuth(token, "synthetic-tenant", { id: "synthetic-user", email: "fixture@example.invalid", name: "Fixture" });
  else useAppStore.getState().clearAuth();
  const calls: unknown[][] = [];
  const state: unknown[] = [{ generation: getAuthSessionSnapshot().generation, text: options.confirm ?? "" }, options.loading ?? false, options.error ?? null];
  let cursor = 0;
  const deleteAccount = vi.fn(async (token: string, ..._apple: unknown[]) => {
    calls.push(["deleteAccount", token]);
    if (options.wait) await options.wait;
    if (options.reject !== undefined) throw options.reject;
    return { success: true, appleAccessRemovalRequired: options.appleAccessRemovalRequired ?? false };
  });
  const me = vi.fn(async (token: string) => {
    calls.push(["me", token]);
    if (options.meFails) throw new Error("synthetic profile failure");
    return { appleLinked: options.appleLinked ?? false };
  });
  const reauthorizeAppleForDeletion = vi.fn(async () => {
    calls.push(["reauthorizeApple"]);
    if (options.changeSessionDuringApple) useAppStore.getState().setAuth("other-token", "other-tenant", { id: "other-user", email: "other@example.invalid", name: "Other" });
    return options.appleCode === undefined ? "synthetic-apple-code" : options.appleCode;
  });
  const showAccountDeletionNotice = vi.fn();
  const clearAuth = vi.fn(() => { calls.push(["clearAuth"]); useAppStore.getState().clearAuth(); });
  const replace = vi.fn((route: string) => { calls.push(["replace", route]); });
  const back = vi.fn(() => { calls.push(["back"]); });
  const context = {
    exports: {} as { default: () => ElementNode },
    KeyboardAvoidingView: "KeyboardAvoidingView", ScrollView: "ScrollView", View: "View", Text: "Text", Pressable: "Pressable", GlassCard: "GlassCard", Input: "Input", Icon: "Icon",
    element: (type: string, props: Props | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: (_target, key) => String(key) }) }),
    useT: () => actual.t, errorMessage: actual.errorMessage,
    useState: () => {
      const index = cursor++;
      return [state[index], (value: unknown) => { state[index] = value; calls.push(["setState", index, value]); }];
    },
    useRef: (value: unknown) => ({ current: value }), useEffect: () => {},
    useAppStore: (select: (store: Props) => unknown) => select({ ...useAppStore.getState(), clearAuth }),
    getAuthSessionSnapshot, isAuthSessionCurrent, SessionChangedError,
    router: { back, replace }, api: { deleteAccount, me }, showAccountDeletionNotice,
    Platform: { OS: os }, reauthorizeAppleForDeletion,
  };
  runInNewContext(code, context, { timeout: 1000 });
  const current = () => {
    cursor = 0;
    const tree = context.exports.default();
    const all = nodes(tree);
    const buttons = all.filter(node => node.type === "Pressable" && Object.hasOwn(node.props, "disabled"));
    expect(buttons).toHaveLength(1);
    return { tree, all, button: buttons[0] };
  };
  return { actual, calls, state, current, deleteAccount, clearAuth, replace, back, showAccountDeletionNotice, me, reauthorizeAppleForDeletion };
}
type Harness = ReturnType<typeof harness>;
function expectNoDeletionActivity(h: Harness) {
  expect(h.deleteAccount).not.toHaveBeenCalled();
  expect(h.clearAuth).not.toHaveBeenCalled();
  expect(h.replace).not.toHaveBeenCalled();
}
function expectSafeFailure(h: Harness, expectedKey: string) {
  expect(h.showAccountDeletionNotice).not.toHaveBeenCalled();
  expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith("synthetic-test-token");
  expect(h.clearAuth).not.toHaveBeenCalled();
  expect(h.replace).not.toHaveBeenCalled();
  expect(h.state[1]).toBe(false);
  expect(h.state[2]).toBe(h.actual.t(expectedKey));
  expect(textLabels(h.current().all)).toContain(h.actual.t(expectedKey));
  expect(textLabels(h.current().all).join(" ")).not.toContain("SECRET_DO_NOT_DISPLAY");
}
function mutateOnce(source: string, before: string, after: string) {
  expect(source.split(before)).toHaveLength(2);
  return source.replace(before, after);
}
function apiBuilder(text = apiSource) {
  const file = parse(text);
  const properties: ts.PropertyAssignment[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === "deleteAccount") properties.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  expect(properties).toHaveLength(1);
  const apiFetch = vi.fn(async (..._args: unknown[]) => ({ success: true }));
  const context = { exports: {} as { invoke: (token: string) => Promise<unknown> }, apiFetch };
  runInNewContext(compile("const invoke = " + properties[0].initializer.getText(file) + "; exports.invoke = invoke;"), context, { timeout: 1000 });
  return { invoke: context.exports.invoke, apiFetch };
}
function expectApiRequest(apiFetch: ReturnType<typeof vi.fn>) {
  expect(apiFetch).toHaveBeenCalledExactlyOnceWith("/users/me", {
    method: "DELETE", token: "synthetic-test-token", body: JSON.stringify({ confirm: "DELETE" }),
  });
}

describe("actual delete-account conditional copy and preserved store interpolation", () => {
  for (const locale of locales) for (const os of platforms) {
    it(`reviewed conditional copy renders: ${locale}/${os}`, () => {
      const h = harness(locale, os);
      const rendered = textLabels(h.current().all);
      for (const [key, value] of Object.entries(reviewedCopy[locale])) {
        expect(h.actual.t(key), key).toBe(value);
        expect(rendered, key).toContain(value);
      }
    });
    it(`existing billing and confirmation interpolate correctly: ${locale}/${os}`, () => {
      const h = harness(locale, os);
      const { all } = h.current();
      const rendered = textLabels(all);
      const billing = h.actual.t("deleteAccount.bullet4");
      expect(billing).toContain(os === "ios" ? "App Store" : "Google Play");
      expect(billing).not.toContain(os === "ios" ? "Google Play" : "App Store");
      expect(billing).not.toContain("{store}");
      expect(rendered).toContain(billing);
      const word = h.actual.t("deleteAccount.confirmPlaceholder");
      const prompt = h.actual.t("deleteAccount.typeToConfirm", { word });
      expect(rendered).toContain(prompt);
      expect(prompt).toContain(word);
      expect(prompt).not.toContain("{word}");
      expect(all.find(node => node.type === "Input")?.props.placeholder).toBe(word);
      expectNoDeletionActivity(h);
    });
  }
});

describe("deletion accessibility", () => {
  for (const locale of locales) for (const os of platforms) {
    it(`names the confirmation field and exposes button state: ${locale}/${os}`, () => {
      const h = harness(locale, os);
      const word = h.actual.t("deleteAccount.confirmPlaceholder");
      const field = h.current().all.find(n => n.type === "Input")!;
      expect(field.props.accessibilityLabel).toBe(h.actual.t("deleteAccount.typeToConfirm", { word }));
      expect(h.current().button.props).toMatchObject({
        accessibilityRole: "button",
        accessibilityState: { disabled: true, busy: false },
      });
      field.props.onChangeText(word);
      expect(h.current().button.props.accessibilityState).toEqual({ disabled: false, busy: false });
      const busy = harness(locale, os, { confirm: word, loading: true });
      expect(busy.current().button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    });
  }

  it("exposes a failed deletion as an alert with safe text", async () => {
    const h = harness("tr", "android", { confirm: "DELETE", reject: { status: 500 } });
    await h.current().button.props.onPress();
    const alert = h.current().all.find(n => n.props.accessibilityRole === "alert");
    expect(alert?.props.accessibilityLiveRegion).toBe("assertive");
    expect(alert?.children).toEqual([h.state[2]]);
  });
});

describe("actual delete-account handler with state, auth, router and API spies", () => {
  it.each([true, false])("keeps only the deletion outcome before auth cleanup: Apple=%s", async (appleAccessRemovalRequired) => {
    const h = harness("en", "ios", { confirm: "DELETE", appleAccessRemovalRequired });
    await h.current().button.props.onPress();
    expect(h.showAccountDeletionNotice).toHaveBeenCalledExactlyOnceWith(appleAccessRemovalRequired);
    expect(h.showAccountDeletionNotice.mock.invocationCallOrder[0]).toBeLessThan(h.clearAuth.mock.invocationCallOrder[0]);
    expect(h.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
  });
  for (const locale of locales) {
    it(`empty, wrong and missing-token guards: ${locale}`, async () => {
      const rejected: Options[] = [{ confirm: "" }, { confirm: " " }, { confirm: "WRONG" }, { confirm: "DELETE", token: null }];
      for (const options of rejected) {
        const h = harness(locale, "ios", options);
        const view = h.current();
        if (options.confirm !== "DELETE") expect(view.button.props.disabled).toBe(true);
        await view.button.props.onPress();
        expectNoDeletionActivity(h);
      }
    });
    it(`localized/literal/trimmed confirmation preserves success order: ${locale}`, async () => {
      const word = translations(locale, "ios").t("deleteAccount.confirmPlaceholder");
      for (const confirm of new Set([word, "DELETE", `  ${word}  `])) {
        const h = harness(locale, "ios", { confirm });
        const view = h.current();
        expect(view.button.props.disabled).toBe(false);
        await view.button.props.onPress();
        // iOS first reads the profile to decide whether Apple re-authorization is needed (F04).
        expect(h.calls.filter(call => call[0] !== "setState")).toEqual([
          ["me", "synthetic-test-token"], ["deleteAccount", "synthetic-test-token"], ["clearAuth"], ["replace", "/(auth)/login"],
        ]);
        expect(h.state[1]).toBe(false);
        expect(h.state[2]).toBe(null);
      }
    });
    it(`failures preserve auth and navigation with safe localized text: ${locale}`, async () => {
      const failures: { reject: unknown; expectedKey: string }[] = [
        { reject: { status: 0, message: "SECRET_DO_NOT_DISPLAY" }, expectedKey: "common.networkError" },
        { reject: { status: 401, message: "SECRET_DO_NOT_DISPLAY" }, expectedKey: "login.invalidCredentials" },
        { reject: { status: 422, message: "SECRET_DO_NOT_DISPLAY" }, expectedKey: "common.invalidInput" },
        { reject: { status: 429, message: "SECRET_DO_NOT_DISPLAY" }, expectedKey: "common.serverError" },
        { reject: { status: 500, message: "SECRET_DO_NOT_DISPLAY" }, expectedKey: "common.serverError" },
        { reject: new Error("SECRET_DO_NOT_DISPLAY"), expectedKey: "deleteAccount.error" },
        { reject: "SECRET_DO_NOT_DISPLAY", expectedKey: "deleteAccount.error" },
      ];
      for (const failure of failures) {
        const h = harness(locale, "ios", { confirm: "DELETE", reject: failure.reject });
        await h.current().button.props.onPress();
        expectSafeFailure(h, failure.expectedKey);
      }
    });
  }

  it("pending request disables the rendered action; auth/navigation wait for resolution", async () => {
    let resolve!: () => void;
    const wait = new Promise<void>(done => { resolve = done; });
    const h = harness("tr", "ios", { confirm: "SİL", wait });
    const pending = h.current().button.props.onPress();
    await vi.waitFor(() => expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith("synthetic-test-token"));
    expect(h.current().button.props.disabled).toBe(true);
    expect(h.clearAuth).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
    resolve();
    await pending;
    expect(h.current().button.props.disabled).toBe(true); // Signed out.
    expect(h.calls.filter(call => call[0] !== "setState").map(call => call[0])).toEqual(["me", "deleteAccount", "clearAuth", "replace"]);
  });
  it("actual Input callback updates confirmation before action can be used", () => {
    const h = harness("tr");
    expect(h.current().button.props.disabled).toBe(true);
    h.current().all.find(node => node.type === "Input")!.props.onChangeText(" SİL ");
    expect(h.current().button.props.disabled).toBe(false);
    expectNoDeletionActivity(h);
  });
  it("back button only navigates back", () => {
    const h = harness();
    const buttons = h.current().all.filter(node => node.type === "Pressable" && !Object.hasOwn(node.props, "disabled"));
    expect(buttons).toHaveLength(1);
    buttons[0].props.onPress();
    expect(h.calls).toEqual([["back"]]);
    expectNoDeletionActivity(h);
  });
  it("actual API property constructs the literal DELETE request against a spy", async () => {
    const { invoke, apiFetch } = apiBuilder();
    await invoke("synthetic-test-token");
    expectApiRequest(apiFetch);
  });
});

describe("in-memory mutation sensitivity (never written to production)", () => {
  it("rejects removing either ready or token guard", async () => {
    for (const mutation of [
      { guard: "if (!token) return;", options: { confirm: "WRONG" } },
      { guard: "if (!ready) return;", options: { confirm: "DELETE", token: null } },
    ]) {
      const original = harness("en", "ios", mutation.options);
      await original.current().button.props.onPress();
      expectNoDeletionActivity(original);
      const code = compileScreen(mutateOnce(screenSource, "if (!ready || !token) return;", mutation.guard));
      const mutant = harness("en", "ios", mutation.options, code);
      await mutant.current().button.props.onPress();
      expect(() => expectNoDeletionActivity(mutant)).toThrow();
    }
  });
  it("rejects removing the remaining-members bullet from the actual rendered tree", () => {
    const original = harness();
    const line = original.actual.t("deleteAccount.bullet3");
    expect(textLabels(original.current().all)).toContain(line);
    const code = compileScreen(mutateOnce(screenSource, 't("deleteAccount.bullet3"),', ""));
    const mutant = harness("en", "ios", {}, code);
    expect(() => expect(textLabels(mutant.current().all)).toContain(line)).toThrow();
  });
  it("rejects replacing safe translated errors with a raw message", async () => {
    const options = { confirm: "DELETE", reject: { status: 500, message: "SECRET_DO_NOT_DISPLAY" } };
    const original = harness("en", "ios", options);
    await original.current().button.props.onPress();
    expectSafeFailure(original, "common.serverError");
    const code = compileScreen(mutateOnce(screenSource, 'errorMessage(err, t("deleteAccount.error"))', "err.message"));
    const mutant = harness("en", "ios", options, code);
    await mutant.current().button.props.onPress();
    expect(() => expectSafeFailure(mutant, "common.serverError")).toThrow();
  });
  it("rejects changing the confirmation body in the real API property", async () => {
    const original = apiBuilder();
    await original.invoke("synthetic-test-token");
    expectApiRequest(original.apiFetch);
    const mutant = apiBuilder(mutateOnce(apiSource, ': { confirm: "DELETE" }),', ': { confirm: "KEEP" }),'));
    await mutant.invoke("synthetic-test-token");
    expect(() => expectApiRequest(mutant.apiFetch)).toThrow();
  });
});

describe("F04 Sign in with Apple re-authorization before deletion", () => {
  it("Apple-linked iOS account sends a fresh authorization code with the deletion", async () => {
    const h = harness("en", "ios", { confirm: "DELETE", appleLinked: true });
    await h.current().button.props.onPress();
    expect(h.me).toHaveBeenCalledExactlyOnceWith("synthetic-test-token");
    expect(h.reauthorizeAppleForDeletion).toHaveBeenCalledOnce();
    expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith("synthetic-test-token", "synthetic-apple-code");
    expect(h.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
  });
  it("a cancelled Apple prompt still deletes and lets the server report manual removal", async () => {
    const h = harness("en", "ios", { confirm: "DELETE", appleLinked: true, appleCode: null, appleAccessRemovalRequired: true });
    await h.current().button.props.onPress();
    expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith("synthetic-test-token");
    expect(h.showAccountDeletionNotice).toHaveBeenCalledExactlyOnceWith(true);
  });
  it("accounts without Apple sign-in never see an Apple prompt", async () => {
    const h = harness("en", "ios", { confirm: "DELETE", appleLinked: false });
    await h.current().button.props.onPress();
    expect(h.reauthorizeAppleForDeletion).not.toHaveBeenCalled();
    expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith("synthetic-test-token");
  });
  it("Android skips the profile lookup and Apple prompt", async () => {
    const h = harness("en", "android", { confirm: "DELETE", appleLinked: true });
    await h.current().button.props.onPress();
    expect(h.me).not.toHaveBeenCalled();
    expect(h.reauthorizeAppleForDeletion).not.toHaveBeenCalled();
    expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith("synthetic-test-token");
  });
  it("a failed profile lookup does not block deletion", async () => {
    const h = harness("en", "ios", { confirm: "DELETE", meFails: true });
    await h.current().button.props.onPress();
    expect(h.reauthorizeAppleForDeletion).not.toHaveBeenCalled();
    expect(h.deleteAccount).toHaveBeenCalledExactlyOnceWith("synthetic-test-token");
  });
  it("a session change during the Apple prompt cancels the old account's deletion", async () => {
    const h = harness("en", "ios", { confirm: "DELETE", appleLinked: true, changeSessionDuringApple: true });
    await h.current().button.props.onPress();
    expect(h.deleteAccount).not.toHaveBeenCalled();
    expect(h.clearAuth).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
  });
  it("the API adds the authorization code only when present", async () => {
    const { invoke, apiFetch } = apiBuilder();
    await invoke("synthetic-test-token");
    expectApiRequest(apiFetch);
    apiFetch.mockClear();
    await (invoke as (token: string, code?: string) => Promise<unknown>)("synthetic-test-token", "synthetic-apple-code");
    expect(apiFetch).toHaveBeenCalledExactlyOnceWith("/users/me", {
      method: "DELETE", token: "synthetic-test-token",
      body: JSON.stringify({ confirm: "DELETE", appleAuthorizationCode: "synthetic-apple-code" }),
    });
  });
});
