import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConversationClosed, parseConversationId, parseConversationUsage } from "./chatConversation";
vi.mock("./i18n", () => ({ t: (key: string) => key }));

// Real localhost HTTP + production apiFetch; synthetic server, no provider, no account.
const ID = "11111111-2222-4333-8444-555555555555";
const choice = { provider: "SYNTHETIC_HTTP", model: "local-model", reasoningEffort: "high" as const };
let client: typeof import("./api"), server: Server;
let requests: Array<{ path: string; method: string; body?: unknown }> = [];
beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const path = req.url!.replace(/\?once=[0-9a-f-]{36}$/, ""); // the id of one press: paidOnce.test.ts
    requests.push({ path, method: req.method!, ...(body ? { body: JSON.parse(body) } : {}) });
    res.setHeader("Content-Type", "application/json");
    if (path === "/api/v1/research/conversations") res.writeHead(201).end(JSON.stringify({ id: ID }));
    else if (path === `/api/v1/research/conversations/${ID}/close`) res.end(JSON.stringify({ id: ID, closed: true }));
    else if (path === `/api/v1/research/conversations/${ID}/usage`) {
      res.end(JSON.stringify({ version: "conversation-usage.v1", conversationId: ID, closed: true, status: "unknown", reason: "call-open", openCalls: 1, totalMicroUsd: null, calls: null, tokens: null }));
    } else if (path === "/api/v1/research/cascade") res.end(JSON.stringify({ answer: "a", provider: "P", model: "m", totalCostUsd: 0 }));
    else if (path === "/api/v1/research/cascade/selected") {
      res.end(JSON.stringify({ answer: "a", provider: choice.provider, model: choice.model, totalCostUsd: 0, selection: choice, attempts: [{ provider: choice.provider, model: choice.model }], escalated: false }));
    } else res.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local test server did not bind");
  vi.stubEnv("EXPO_PUBLIC_API_URL", `http://127.0.0.1:${address.port}/api/v1`);
  vi.stubEnv("EXPO_PUBLIC_ENV", "development"); vi.stubEnv("EXPO_PUBLIC_MOCK", "0");
  vi.resetModules(); client = await import("./api");
});
beforeEach(() => { requests = []; client.setAuthSessionAccessor(null); client.setApiRefreshHook(null); client.setOfflineModeAccessor(null); });
afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) { const closed = new Promise<void>(resolve => server.close(() => resolve())); server.closeAllConnections(); await closed; }
});

describe("chat conversation adapter over synthetic local HTTP", () => {
  it("opens, attaches the id to both chat calls, closes and reads the usage as returned", async () => {
    const id = parseConversationId(await client.api.openChatConversation("t"));
    expect(id).toBe(ID);
    await client.api.cascade("t", "q", id!);
    await client.api.selectedCascade("t", "q", choice, id!);
    expect(parseConversationClosed(await client.api.closeChatConversation("t", id!), id!)).toBe(true);
    expect(parseConversationUsage(await client.api.chatConversationUsage("t", id!), id!)).toEqual({ kind: "unknown", reason: "call-open" });
    expect(requests.map(r => [r.method, r.path])).toEqual([
      ["POST", "/api/v1/research/conversations"], ["POST", "/api/v1/research/cascade"], ["POST", "/api/v1/research/cascade/selected"],
      ["POST", `/api/v1/research/conversations/${ID}/close`], ["GET", `/api/v1/research/conversations/${ID}/usage`],
    ]);
    expect(requests[1].body).toEqual({ prompt: "q", conversationId: ID });
    expect(requests[2].body).toEqual({ prompt: "q", selection: choice, conversationId: ID });
  });
  it("without an id the bodies are exactly the legacy ones", async () => {
    await client.api.cascade("t", "q");
    await client.api.selectedCascade("t", "q", choice);
    expect(requests[0].body).toEqual({ prompt: "q" });
    expect(requests[1].body).toEqual({ prompt: "q", selection: choice });
  });
});
