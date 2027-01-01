import { afterEach, expect, it, vi } from "vitest";
import { api } from "./api";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
afterEach(() => { vi.unstubAllGlobals(); });

const user = { id: "u1", email: "a@example.invalid" };
const answer = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async () =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })));

it.each([{ user }, { user, token: "" }, { user, token: 7 }, { token: "t" }])(
  "refuses a sign-in answer that is no session %j", async body => {
    answer(body);
    await expect(api.login("a@example.invalid", "password")).rejects.toMatchObject({ status: 502 });
  });

it("takes a whole session", async () => {
  answer({ user, token: "t", refreshToken: "r" });
  await expect(api.login("a@example.invalid", "password")).resolves.toMatchObject({ token: "t" });
});
