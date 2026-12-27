import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));

// Real localhost HTTP + production apiFetch; all identities and answers are
// synthetic. No backend, provider, account or simulator is contacted.
const choice = { provider: "SYNTHETIC_HTTP", model: "local-model", reasoningEffort: "high" as const };
let client: typeof import("./api"), server: Server;
let mode: "normal" | "unavailable" | "old-server" | "disconnect" | "delay-options" = "normal";
let requests: Array<{ path: string; method: string; auth: string; body?: unknown }> = [];
let observedOptions: (() => void) | undefined;
beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const path = req.url!.replace(/\?once=[0-9a-f-]{36}$/, ""), auth = req.headers.authorization ?? "";
    requests.push({ path, method: req.method!, auth, ...(body ? { body: JSON.parse(body) } : {}) });
    res.setHeader("Content-Type", "application/json");
    if (auth !== "Bearer synthetic-http-token") { res.writeHead(401).end(JSON.stringify({ error: "synthetic auth required" })); return; }
    if (path === "/api/v1/research/cascade/options") {
      observedOptions?.();
      if (mode === "delay-options") return;
      res.setHeader("Cache-Control", "private, no-store");
      res.end(JSON.stringify({ selectionContract: "exact-single-v1", selections: [{ provider: choice.provider, model: choice.model, reasoningEfforts: ["high"] }] }));
    } else if (path === "/api/v1/research/cascade/selected") {
      if (mode === "disconnect") { req.socket.destroy(); return; }
      if (mode === "unavailable" || mode === "old-server") { res.writeHead(mode === "unavailable" ? 400 : 404).end(JSON.stringify({ error: "synthetic unavailable" })); return; }
      res.end(JSON.stringify({ answer: "Synthetic HTTP answer", provider: choice.provider, model: choice.model, totalCostUsd: 0,
        selection: choice, attempts: [{ provider: choice.provider, model: choice.model }], escalated: false }));
    } else if (path === "/api/v1/research/cascade") {
      res.end(JSON.stringify({ answer: "Synthetic automatic answer", provider: "SYNTHETIC_AUTO", model: "actual-automatic", totalCostUsd: 0 }));
    } else res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local test server did not bind");
  vi.stubEnv("EXPO_PUBLIC_API_URL", `http://127.0.0.1:${address.port}/api/v1`);
  vi.stubEnv("EXPO_PUBLIC_ENV", "development"); vi.stubEnv("EXPO_PUBLIC_MOCK", "0");
  vi.resetModules(); client = await import("./api");
});
beforeEach(() => { mode = "normal"; requests = []; observedOptions = undefined;
  client.setAuthSessionAccessor(null); client.setApiRefreshHook(null); client.setOfflineModeAccessor(null); });
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) { const closed = new Promise<void>(resolve => server.close(() => resolve())); server.closeAllConnections(); await closed; }
});

describe("mobile Ask adapter over synthetic local HTTP", () => {
  it("authenticates discovery and sends exact selection; Automatic requires a separate explicit request", async () => {
    expect((await client.api.askModelOptions("synthetic-http-token")).selections[0].model).toBe(choice.model);
    expect(await client.api.selectedCascade("synthetic-http-token", "local question", choice)).toMatchObject({ answer: "Synthetic HTTP answer", provider: choice.provider, model: choice.model, selection: choice });
    expect(requests.map(r => [r.method, r.path])).toEqual([
      ["GET", "/api/v1/research/cascade/options"], ["POST", "/api/v1/research/cascade/selected"],
    ]);
    expect(requests[1].body).toEqual({ prompt: "local question", selection: choice });
    expect((await client.api.cascade("synthetic-http-token", "explicit automatic")).model).toBe("actual-automatic");
    expect(requests[2].body).toEqual({ prompt: "explicit automatic" });
  });
  it.each(["unavailable", "old-server"] as const)("%s keeps failure on the selected path", async failure => {
    mode = failure;
    await expect(client.api.selectedCascade("synthetic-http-token", "question", choice)).rejects.toMatchObject({ status: failure === "unavailable" ? 400 : 404 });
    expect(requests).toHaveLength(1); expect(requests[0].path).toBe("/api/v1/research/cascade/selected");
  });
  it("network loss surfaces an error; a manual retry still targets the selected model", async () => {
    mode = "disconnect";
    await expect(client.api.selectedCascade("synthetic-http-token", "question", choice)).rejects.toMatchObject({ status: 0 });
    mode = "normal";
    expect((await client.api.selectedCascade("synthetic-http-token", "question", choice)).model).toBe(choice.model);
    expect(requests).toHaveLength(2); expect(requests.every(r => r.path.endsWith("/cascade/selected"))).toBe(true);
  });
  it("cancels a pending metadata read and can reconnect without an inference request", async () => {
    mode = "delay-options";
    const seen = new Promise<void>(resolve => { observedOptions = resolve; });
    const controller = new AbortController();
    const pending = client.api.askModelOptions("synthetic-http-token", { signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ status: 0 });
    await seen; controller.abort(); await rejected;
    mode = "normal";
    expect((await client.api.askModelOptions("synthetic-http-token")).selections).toHaveLength(1);
    expect(requests).toHaveLength(2); expect(requests.every(r => r.method === "GET")).toBe(true);
  });
});
