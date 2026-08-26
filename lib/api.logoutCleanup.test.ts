import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./i18n", () => ({ t: (key: string) => key }));

import { ApiError, api, apiFetch, setApiRefreshHook } from "./api";

function response(status: number, body: unknown = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function authorizationAt(fetchSpy: ReturnType<typeof vi.fn>, index: number): string | undefined {
  const options = fetchSpy.mock.calls[index]?.[1] as RequestInit | undefined;
  return (options?.headers as Record<string, string> | undefined)?.Authorization;
}

describe("logout cleanup authentication boundary", () => {
  beforeEach(() => {
    setApiRefreshHook(null);
  });

  afterEach(() => {
    setApiRefreshHook(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("surfaces push-token delete 401 without refreshing into a newer session", async () => {
    const refreshHook = vi.fn().mockResolvedValue("new-jwt");
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(response(401, { error: "expired old session" }))
      .mockResolvedValueOnce(response(204));
    vi.stubGlobal("fetch", fetchSpy);
    setApiRefreshHook(refreshHook);

    const outcome = await api
      .unregisterPushToken("old-jwt", "ExponentPushToken[cached]")
      .then(
        () => ({ kind: "resolved" as const }),
        (error: unknown) => ({ kind: "rejected" as const, error }),
      );

    expect(fetchSpy.mock.calls.map((_, index) => authorizationAt(fetchSpy, index))).toEqual([
      "Bearer old-jwt",
    ]);
    expect(outcome).toMatchObject({
      kind: "rejected",
      error: {
      name: "ApiError",
      status: 401,
      message: "expired old session",
      } satisfies Partial<ApiError>,
    });
    expect(refreshHook).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(authorizationAt(fetchSpy, 0)).toBe("Bearer old-jwt");
  });

  it("keeps refresh and one replay for ordinary authenticated requests", async () => {
    const refreshHook = vi.fn().mockResolvedValue("new-jwt");
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(response(401, { error: "expired" }))
      .mockResolvedValueOnce(response(200, { id: "current-user" }));
    vi.stubGlobal("fetch", fetchSpy);
    setApiRefreshHook(refreshHook);

    await expect(apiFetch<{ id: string }>("/users/me", { token: "old-jwt" })).resolves.toEqual({
      id: "current-user",
    });

    expect(refreshHook).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(authorizationAt(fetchSpy, 0)).toBe("Bearer old-jwt");
    expect(authorizationAt(fetchSpy, 1)).toBe("Bearer new-jwt");
  });
});
