import { beforeEach, describe, expect, it, vi } from "vitest";

const runtime = vi.hoisted(() => ({
  state: { token: null as string | null, hydrated: true },
  segments: ["(auth)", "login"],
  dependencies: undefined as readonly unknown[] | undefined,
  replace: vi.fn(),
  deferEffects: false,
  effects: [] as Array<() => void>,
}));
const router = { replace: runtime.replace };

// Execute the actual hook's effect only when React would observe changed
// dependencies. Navigation keeps this guard mounted throughout each case.
vi.mock("react", () => ({
  useEffect: (effect: () => void, dependencies: readonly unknown[]) => {
    const changed = !runtime.dependencies || dependencies.length !== runtime.dependencies.length ||
      dependencies.some((value, index) => !Object.is(value, runtime.dependencies![index]));
    runtime.dependencies = dependencies;
    if (changed) {
      if (runtime.deferEffects) runtime.effects.push(effect);
      else effect();
    }
  },
}));
vi.mock("expo-router", () => ({ useRouter: () => router, useSegments: () => runtime.segments }));
vi.mock("./store", () => ({ useAppStore: Object.assign((selector: (state: typeof runtime.state) => unknown) => selector(runtime.state), { getState: () => runtime.state }) }));
import { useAuthGuard } from "./useAuthGuard";

function renderAt(segments: string[]) {
  runtime.segments = segments;
  return useAuthGuard();
}
beforeEach(() => {
  runtime.state = { token: null, hydrated: true };
  runtime.dependencies = undefined;
  runtime.replace.mockClear();
  runtime.deferEffects = false;
  runtime.effects = [];
});

describe("retained native auth guard navigation", () => {
  it("redirects an anonymous protected route", () => {
    renderAt(["(tabs)", "companies"]);
    expect(runtime.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
  });
  it("waits for hydration before redirecting", () => {
    runtime.state.hydrated = false;
    renderAt(["(tabs)", "companies"]);
    expect(runtime.replace).not.toHaveBeenCalled();
    runtime.state.hydrated = true;
    renderAt(["(tabs)", "companies"]);
    expect(runtime.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
  });
  it("redirects a protected deep link after logout with unchanged anonymous auth state", () => {
    runtime.state.token = "fixture-session";
    renderAt(["(tabs)", "companies"]);
    runtime.state.token = null;
    renderAt(["(auth)", "login"]);
    runtime.replace.mockClear();
    renderAt(["(tabs)", "companies"]);
    expect(runtime.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
  });
  it("redirects a second anonymous protected navigation while the guard stays mounted", () => {
    renderAt(["(tabs)", "companies"]);
    runtime.replace.mockClear();
    renderAt(["settings"]);
    expect(runtime.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
  });
  it("leaves login and registration routes accessible to anonymous users", () => {
    renderAt(["(auth)", "login"]);
    renderAt(["(auth)", "register"]);
    expect(runtime.replace).not.toHaveBeenCalled();
  });
  it("does not redirect a new login from an already queued anonymous effect", () => {
    runtime.deferEffects = true;
    renderAt(["(tabs)", "companies"]);
    runtime.state.token = "new-fixture-session";
    runtime.effects.forEach(effect => effect());
    expect(runtime.replace).not.toHaveBeenCalled();
  });
  it("does not redirect authenticated route changes", () => {
    runtime.state.token = "fixture-session";
    renderAt(["(tabs)", "companies"]);
    renderAt(["settings"]);
    expect(runtime.replace).not.toHaveBeenCalled();
  });
  it("does not repeat redirect for a fresh segment array with the same route", () => {
    renderAt(["(tabs)", "companies"]);
    renderAt(["(tabs)", "companies"]);
    expect(runtime.replace).toHaveBeenCalledTimes(1);
  });
});
