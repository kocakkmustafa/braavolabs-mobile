import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as core from "@sentry/core";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

// Exercise the callbacks installed by the real lazy wrapper with an isolated
// SDK stub. No environment from the host and no network transport.
async function hooks() {
  const init = vi.fn();
  const source = readFileSync(new URL("./observability.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const wrapper: { setCrashReportsAllowed?: (yes: boolean) => Promise<void> } = {};
  runInNewContext(outputText, {
    exports: wrapper, require: () => ({ init }),
    process: { env: { EXPO_PUBLIC_SENTRY_DSN: "synthetic" } },
  });
  await wrapper.setCrashReportsAllowed!(true);
  return init.mock.calls[0][0];
}

describe("mobile diagnostic redaction", () => {
  it("removes nested structured fields and keeps diagnostic context without mutating input", async () => {
    const { beforeSend } = await hooks();
    const extra = { source: "restore", status: 503, accessToken: "PRIVATE", refresh_token: "PRIVATE",
      purchaseToken: "PRIVATE", transactionReceipt: ["PRIVATE"], receipt: { value: "PRIVATE" },
      passwordHash: "PRIVATE", api_key: "PRIVATE", email: "PRIVATE", name: "PRIVATE",
      phone: 123456789, Authorization: "PRIVATE", "Set-Cookie": "PRIVATE" };
    const result = beforeSend({ extra, tags: { build: "dev" } });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|123456789/);
    expect(result.extra).toMatchObject({ source: "restore", status: 503 });
    expect(result.tags.build).toBe("dev");
    expect(extra.accessToken).toBe("PRIVATE");
  });

  it.each(["beforeSend", "beforeBreadcrumb", "beforeSendTransaction", "beforeSendSpan"])(
    "filters mobile identity fields, serialized payloads and request addresses in %s",
    async callback => {
      const filter = (await hooks())[callback];
      const data = {
        idToken: "PRIVATE", identityToken: "PRIVATE", codeVerifier: "PRIVATE", pushToken: "PRIVATE",
        originalTransactionId: "PRIVATE", transactionId: "PRIVATE", "http.url": "https://example.invalid/PRIVATE",
        url: "https://example.invalid/?token=PRIVATE",
        body: JSON.stringify({ body: JSON.stringify({ token: "PRIVATE" }) }),
      };
      const result = filter({
        data, request: { url: "https://user:PRIVATE@example.invalid/", query_string: "token=PRIVATE" },
        description: "GET https://example.invalid/path?token=PRIVATE",
        message: "Callback braavolabs://oauth/github/callback?code=PRIVATE&state=PRIVATE",
        auth: { code: "PRIVATE", state: "PRIVATE", codeVerifier: "PRIVATE" },
        serializedCallback: JSON.stringify({ code: "PRIVATE", state: "PRIVATE" }),
        trace_id: "trace-fixture", op: "request", contexts: { data },
      });
      expect(JSON.stringify(result)).not.toContain("PRIVATE");
      expect(result).toMatchObject({ trace_id: "trace-fixture", op: "request" });
    },
  );

  it("hides the handle and the code of a second sign-in step, as fields and as text", async () => {
    const { beforeSend } = await hooks();
    const sent = { handle: "PRIVATE", code: "PRIVATE" }, asked = { details: { secondStepHandle: "PRIVATE" } };
    const result = beforeSend({ extra: { sent, asked, a: JSON.stringify(sent), b: JSON.stringify(asked) } });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    // A code that stands alone is an error name and stays readable.
    expect(beforeSend({ extra: { code: "SECOND_STEP_WRONG" } }).extra.code).toBe("SECOND_STEP_WRONG");
  });

  it("never falls back to the original subtree at the recursion limit", async () => {
    const { beforeSend } = await hooks();
    const nested = { token: "PRIVATE" };
    const deep = Array.from({ length: 24 }).reduce<object>(child => ({ child }), nested);
    const cycle: Record<string, unknown> = { deep };
    cycle.self = cycle;
    expect(JSON.stringify(beforeSend({ extra: cycle }))).not.toContain("PRIVATE");
  });

  it("scrubs breadcrumb messages and data, including escaped strings and bearer values", async () => {
    const { beforeBreadcrumb } = await hooks();
    const crumb = { category: "request", message: "Failed Bearer PRIVATE",
      data: { body: JSON.stringify({ password: 'quoted "PRIVATE' }), headers: { "X-Auth-Token": "PRIVATE" } } };
    const result = beforeBreadcrumb(crumb);
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(result.category).toBe("request");
    expect(crumb.data.headers["X-Auth-Token"]).toBe("PRIVATE");
  });
});

describe("crash reports only with consent", () => {
  const scope = { clear: () => {} };
  const stub = () => ({ init: vi.fn(), close: vi.fn(async () => {}), captureException: vi.fn(),
    getGlobalScope: () => scope, getIsolationScope: () => scope, getCurrentScope: () => scope });
  function load(sdk: any = stub()) {
    const { outputText } = ts.transpileModule(readFileSync(new URL("./observability.ts", import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const wrapper: any = {};
    runInNewContext(outputText, { exports: wrapper, require: () => sdk, process: { env: { EXPO_PUBLIC_SENTRY_DSN: "synthetic" } } });
    return { sdk, wrapper };
  }

  it("starts and sends nothing before a yes", async () => {
    const { sdk, wrapper } = load();
    wrapper.captureException(new Error("early"));
    await wrapper.setCrashReportsAllowed(false);
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  it("asks for crashes and errors only: no traces, no session records", async () => {
    const { sdk, wrapper } = load();
    await wrapper.setCrashReportsAllowed(true);
    const options = sdk.init.mock.calls[0][0];
    expect(options).not.toHaveProperty("tracesSampleRate");
    expect(options).not.toHaveProperty("tracesSampler");
    expect(options).not.toHaveProperty("replaysSessionSampleRate");
    expect(options).toMatchObject({ enableAutoSessionTracking: false, sendClientReports: false });
    // iPhone: no report for a freeze, no native trail of web requests.
    expect(options).toMatchObject({ enableAppHangTracking: false, enableNetworkBreadcrumbs: false });
  });

  it("stops when the yes is withdrawn, and starts again after a new one", async () => {
    const { sdk, wrapper } = load();
    await wrapper.setCrashReportsAllowed(true);
    const { beforeSend } = sdk.init.mock.calls[0][0];
    await wrapper.setCrashReportsAllowed(false);
    wrapper.captureException(new Error("late"));
    expect(sdk.close).toHaveBeenCalledTimes(1);
    expect(sdk.captureException).not.toHaveBeenCalled();
    expect(beforeSend({ message: "queued" })).toBeNull();
    await wrapper.setCrashReportsAllowed(true);
    expect(sdk.init).toHaveBeenCalledTimes(2);
  });

  it("a quick off and on again waits for the old SDK to close", async () => {
    const { sdk, wrapper } = load();
    await wrapper.setCrashReportsAllowed(true);
    let closed!: () => void;
    sdk.close.mockReturnValueOnce(new Promise<void>(resolve => { closed = resolve; }));
    const off = wrapper.setCrashReportsAllowed(false);
    const on = wrapper.setCrashReportsAllowed(true);
    await Promise.resolve();
    expect(sdk.init).toHaveBeenCalledTimes(1);
    closed();
    await Promise.all([off, on]);
    expect(sdk.init).toHaveBeenCalledTimes(2);
  });

  it("off, on and off again while the old SDK closes starts nothing", async () => {
    const { sdk, wrapper } = load();
    await wrapper.setCrashReportsAllowed(true);
    let closed!: () => void;
    sdk.close.mockReturnValueOnce(new Promise<void>(resolve => { closed = resolve; }));
    const calls = [false, true, false].map(yes => wrapper.setCrashReportsAllowed(yes));
    closed();
    await Promise.all(calls);
    expect(sdk.init).toHaveBeenCalledTimes(1);
  });

  it("a report after a new yes carries no step recorded under an earlier one", async () => {
    // The scopes of the real library: they outlive its close().
    const sent: core.Event[] = [];
    const { wrapper } = load({
      ...core,
      init: (options: any) => core.initAndBind(core.ServerRuntimeClient, {
        ...options, dsn: "https://synthetic@example.invalid/1", integrations: [], stackParser: () => [],
        transport: () => ({ flush: async () => true, send: async (envelope: any) => { sent.push(envelope[1][0][1]); return {}; } }),
      }),
      close: async () => { await core.getClient()?.close(); },
    });
    const steps = (event: core.Event) => event.breadcrumbs?.map(crumb => crumb.message) ?? [];
    const step = (message: string) => {
      core.addBreadcrumb({ message });
      core.getGlobalScope().addBreadcrumb({ message: `${message} global` });
      core.getCurrentScope().addBreadcrumb({ message: `${message} current` });
    };

    await wrapper.setCrashReportsAllowed(true);
    step("first yes");
    wrapper.captureException(new Error("one"));
    await core.flush();
    await wrapper.setCrashReportsAllowed(false);
    core.addBreadcrumb({ message: "no" });
    await wrapper.setCrashReportsAllowed(true);
    step("second yes");
    wrapper.captureException(new Error("two"));
    await core.flush();

    expect(sent).toHaveLength(2);
    expect(steps(sent[0]).sort()).toEqual(["first yes", "first yes current", "first yes global"]);
    expect(steps(sent[1]).sort()).toEqual(["second yes", "second yes current", "second yes global"]);
  });
});
