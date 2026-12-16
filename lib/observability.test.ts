import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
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
  const wrapper: { initObservability?: () => Promise<void> } = {};
  runInNewContext(outputText, {
    exports: wrapper, require: () => ({ init }),
    process: { env: { EXPO_PUBLIC_SENTRY_DSN: "synthetic" } },
  });
  await wrapper.initObservability!();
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
