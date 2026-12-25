import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The whole sign-in path of the real api client and the real store; only the network and the device storage are synthetic.
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); } },
}));
vi.mock("./secureStorage", () => ({
  secureStorage: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); }, removeItem: async (k: string) => { disk.delete(k); } },
}));

import { api, ApiError, SessionChangedError, setOfflineModeAccessor } from "./api";
import { dismissClosedAccount, useClosedAccount } from "./closedAccount";
import { errorMessage, setLocale, t } from "./i18n";
import { leaveSignIn, submitSecondStep, useSecondStep } from "./secondStep";
import { useAppStore } from "./store";

const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
const session = () => ({ token: randomUUID(), refreshToken: randomUUID(), user: { id: "u1", email: "u@example.invalid", name: "U" }, tenant: { id: "t1" } });
const required = (secondStepHandle: unknown) => answer({ code: "SECOND_STEP_REQUIRED", error: "Enter the code.", details: { secondStepHandle } }, 403);
const CODE = "123456";

const ways: [string, string, () => Promise<any>][] = [
  ["email and password", "/auth/login", () => api.login("u@example.invalid", randomUUID())],
  ["registration", "/auth/register", () => api.register({ email: "u@example.invalid", password: randomUUID(), name: "U", tenantName: "T" })],
  ["Apple", "/auth/apple/mobile", () => api.loginWithApple({ identityToken: randomUUID(), nonce: randomUUID() })],
  ["Google code", "/auth/google/mobile/code", () => api.loginWithGoogleCode({ code: randomUUID() })],
  ["Google token", "/auth/google/mobile", () => api.loginWithGoogle({ idToken: randomUUID(), nonce: randomUUID() })],
  ["GitHub", "/auth/github/mobile", () => api.loginWithGithub({ code: randomUUID(), redirectUri: "braavolabs://x", codeVerifier: randomUUID() })],
];

let requests: { path: string; body: any; init: any }[];
let next: (() => unknown)[];
const say = (...answers: unknown[]) => next.push(...answers.map(a => () => a));
const settle = async () => { await new Promise(done => setTimeout(done, 5)); };
/** Starts a sign-in up to the open question. */
async function begin(way = ways[0][2], handle: string = randomUUID()) {
  say(required(handle));
  const result = way().then(value => ({ value, error: undefined }), error => ({ value: undefined, error }));
  await vi.waitFor(() => expect(useSecondStep.getState().id).not.toBeNull());
  return { handle, result, id: useSecondStep.getState().id! };
}
/** An answer the test lets through later. */
function held() {
  let release!: (value: unknown) => void;
  say(new Promise(done => { release = done; }));
  return (value: unknown) => release(value);
}

beforeEach(() => {
  setLocale("en", { persist: false });
  requests = []; next = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
    requests.push({ path: String(url).replace(/^.*\/api\/v1/, ""), body: init.body ? JSON.parse(init.body) : undefined, init });
    const step = next.shift();
    if (!step) throw new Error("unexpected request");
    return step();
  }));
  useAppStore.getState().clearAuth();
  dismissClosedAccount();
});
afterEach(() => { leaveSignIn(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setOfflineModeAccessor(() => useAppStore.getState().offlineMode); });

describe("every way in", () => {
  it.each(ways)("%s waits for the code and gets the session of the second step", async (_name, path, way) => {
    const { handle, result, id } = await begin(way);
    const given = session();
    say(answer(given));
    await expect(submitSecondStep(id, CODE)).resolves.toBe("done");
    expect((await result).value).toEqual(given);
    expect(requests.map(r => r.path)).toEqual([path, "/auth/second-step"]);
    expect(requests[1].body).toEqual({ handle, code: CODE });
    expect(requests[1].init).toMatchObject({ method: "POST", cache: "no-store" });
    expect(useSecondStep.getState().id).toBeNull();
  });

  it.each(ways)("%s against a server without the second step is one request and no question", async (_name, path, way) => {
    const given = session();
    const seen = vi.fn();
    const stop = useSecondStep.subscribe(seen);
    say(answer(given));
    await expect(way()).resolves.toEqual(given);
    expect(requests.map(r => r.path)).toEqual([path]);
    say(answer({ error: "no" }, 401));
    await expect(way()).rejects.toMatchObject({ status: 401 });
    say(answer({ error: "no", code: "OTHER" }, 403));
    await expect(way()).rejects.toMatchObject({ status: 403, code: "OTHER" });
    stop();
    expect(seen).not.toHaveBeenCalled();
  });

  it("asks nothing when the server names no handle", async () => {
    for (const handle of [undefined, "", 7, { a: 1 }]) {
      say(required(handle));
      await expect(ways[0][2]()).rejects.toMatchObject({ status: 403, code: "SECOND_STEP_REQUIRED" });
    }
    expect(useSecondStep.getState().id).toBeNull();
  });

  it("goes to the server while new AI requests are blocked", async () => {
    setOfflineModeAccessor(() => true);
    const { result, id } = await begin();
    const given = session();
    say(answer(given));
    await expect(submitSecondStep(id, CODE)).resolves.toBe("done");
    expect((await result).value).toEqual(given);
  });
});

describe("answers of the server", () => {
  it("keeps the question after a wrong code, too many tries, a failure and no network", async () => {
    const { handle, result, id } = await begin();
    const steps: [() => unknown, string][] = [
      [() => answer({ code: "SECOND_STEP_WRONG" }, 400), "wrong"],
      [() => answer({ error: "Validation failed" }, 400), "wrong"],
      [() => answer({ code: "SECOND_STEP_TOO_MANY" }, 429), "tooMany"],
      [() => answer({ error: "Too many requests" }, 429), "wait"],
      [() => answer({ error: "Too many requests", code: "RATE_LIMITED" }, 429), "wait"],
      [() => answer({}, 503), "failed"],
      [() => answer({ message: "no session here" }), "failed"],
      [() => { throw new TypeError("Network request failed"); }, "offline"],
    ];
    for (const [reply, outcome] of steps) {
      next.push(reply);
      await expect(submitSecondStep(id, CODE)).resolves.toBe(outcome);
      expect(useSecondStep.getState().id).toBe(id);
      expect(useAppStore.getState().token).toBeNull();
    }
    const given = session(), recovery = "ab-cd-12";
    say(answer(given));
    await expect(submitSecondStep(id, recovery)).resolves.toBe("done");
    expect(requests.at(-1)!.body).toEqual({ handle, code: recovery });
    expect((await result).value).toEqual(given);
  });

  it("goes back to the start with a sentence when the question expired", async () => {
    const { result, id } = await begin();
    say(answer({ code: "SECOND_STEP_EXPIRED", error: "raw" }, 400));
    await expect(submitSecondStep(id, CODE)).resolves.toBe("expired");
    expect(useSecondStep.getState().id).toBeNull();
    expect(errorMessage((await result).error)).toBe(t("secondStep.expired"));
    await expect(submitSecondStep(id, CODE)).resolves.toBe("gone");
    expect(requests).toHaveLength(2);
  });

  it("treats a closed account as sign-in does", async () => {
    const { result, id } = await begin();
    const pass = randomUUID();
    say(answer({ code: "ACCOUNT_CLOSED", details: { closedAccountToken: pass } }, 403));
    await expect(submitSecondStep(id, CODE)).resolves.toBe("closed");
    expect(useSecondStep.getState().id).toBeNull();
    expect(useClosedAccount.getState()).toEqual({ open: true, pass });
    expect((await result).error).toMatchObject({ status: 403, code: "ACCOUNT_CLOSED" });
  });

  it("sends one request for two submits", async () => {
    const { id } = await begin();
    const release = held();
    const first = submitSecondStep(id, CODE);
    await expect(submitSecondStep(id, CODE)).resolves.toBe("gone");
    release(answer(session()));
    await expect(first).resolves.toBe("done");
    expect(requests.filter(r => r.path === "/auth/second-step")).toHaveLength(1);
  });
});

describe("a sign-in that was left", () => {
  it.each(["going back", "another sign-in"])("a late session after %s signs nobody in", async how => {
    const { result, id } = await begin();
    const release = held();
    const sent = submitSecondStep(id, CODE);
    await settle();
    const signal: AbortSignal = requests.at(-1)!.init.signal;
    if (how === "going back") leaveSignIn();
    else { say(answer({}, 401)); await ways[1][2]().catch(() => {}); }
    release(answer(session()));
    await expect(sent).resolves.toBe("gone");
    expect(signal.aborted).toBe(true);
    expect((await result).error).toBeInstanceOf(SessionChangedError);
    expect(useSecondStep.getState().id).toBeNull();
  });

  it.each(ways)("a direct session (%s) that arrives after the person left is not taken", async (_name, _path, way) => {
    const release = held();
    const waiting = way();
    leaveSignIn();
    release(answer(session()));
    await expect(waiting).rejects.toBeInstanceOf(SessionChangedError);
  });

  it.each(ways)("a leave from before (%s: the provider's sheet was still open) drops nothing", async (_name, _path, way) => {
    leaveSignIn();
    const given = session();
    say(answer(given));
    await expect(way()).resolves.toEqual(given);
    leaveSignIn();
    const { result, id } = await begin(way);
    say(answer(given));
    await expect(submitSecondStep(id, CODE)).resolves.toBe("done");
    expect((await result).value).toEqual(given);
  });

  it("does not ask when the person left while the first answer was on its way", async () => {
    const release = held();
    const waiting = ways[0][2]();
    leaveSignIn();
    release(required(randomUUID()));
    await expect(waiting).rejects.toBeInstanceOf(SessionChangedError);
    expect(useSecondStep.getState().id).toBeNull();
  });

  it("the question of an earlier sign-in never stands over a later one", async () => {
    const release = held();
    const first = ways[0][2]().catch(error => error);
    const later = await begin(ways[2][2]);
    release(required(randomUUID()));
    expect(await first).toBeInstanceOf(SessionChangedError);
    expect(useSecondStep.getState().id).toBe(later.id);
    say(answer(session()));
    await submitSecondStep(later.id, CODE);
    expect(requests.at(-1)!.body.handle).toBe(later.handle);
  });

  it("an ordinary session that arrives after another sign-in began is not taken either", async () => {
    const release = held();
    const first = ways[0][2]().catch(error => error);
    const given = session();
    say(answer(given));
    await expect(ways[2][2]()).resolves.toEqual(given);
    release(answer(session()));
    expect(await first).toBeInstanceOf(SessionChangedError);
  });
});

it("keeps the handle and the code out of storage, logs, state and errors", async () => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map(name => vi.spyOn(console, name).mockImplementation(() => {}));
  const typed = randomUUID();
  const { handle, result, id } = await begin();
  say(answer({ code: "SECOND_STEP_WRONG", details: { handle } }, 400));
  await submitSecondStep(id, typed);
  const during = inspect([useSecondStep.getState(), useAppStore.getState()], { depth: 9 });
  say(answer({ code: "SECOND_STEP_EXPIRED", details: { handle } }, 400));
  await submitSecondStep(id, typed);
  const { error } = await result;
  expect(error).toBeInstanceOf(ApiError);
  const second = await begin(ways[0][2], handle);
  leaveSignIn();
  const everything = [
    during, inspect(error, { depth: 9, showHidden: true }), inspect((await second.result).error, { depth: 9, showHidden: true }),
    inspect([...disk]), inspect(logs.map(log => log.mock.calls), { depth: 9 }),
  ].join("\n");
  expect(everything).not.toContain(handle);
  expect(everything).not.toContain(typed);
  for (const request of requests) expect(request.path).not.toMatch(/[?#]/);
  expect(useAppStore.getState()).toMatchObject({ token: null, refreshToken: null, user: null });
});
