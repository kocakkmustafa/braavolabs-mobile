import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { ArtifactPreview } from "../components/ArtifactPreview";
import fixture from "./artifact-review-v1.fixture.json";
import type { ReviewSource } from "./artifactPreview";

// Execute the component with deterministic native and hook boundaries.
const ui = vi.hoisted(() => ({
  value: null as unknown,
  source: null as ReviewSource | null,
  effect: () => () => {},
  blur: () => {},
  background: (_state: string) => {},
}));
vi.mock("react", () => ({
  createContext: () => ({}), useContext: () => ui.source,
  useLayoutEffect: (effect: typeof ui.effect) => { ui.effect = effect; },
  useState: () => [ui.value, (next: unknown) => { ui.value = next; }],
}));
vi.mock("react-native", () => ({
  View: "View", Text: "Text", AppState: { currentState: "active",
    addEventListener: (_: string, fn: typeof ui.background) => { ui.background = fn; return { remove() {} }; } },
}));
vi.mock("expo-router", () => ({ useNavigation: () => ({
  isFocused: () => true, addListener: (_: string, fn: typeof ui.blur) => { ui.blur = fn; return () => {}; },
}) }));
vi.mock("./store", () => ({ getAuthSessionSnapshot: () => ({
  tenantId: "synthetic-tenant", userId: "synthetic-user", generation: 4, token: "synthetic",
}) }));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("./i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_: string, text: string) => createHash("sha256").update(text).digest("hex"),
}));

const { preview, nowMs } = fixture;
const card = { id: fixture.previewRequest.approvalId, status: "PENDING" as const, type: "PLAN", runId: "synthetic-run" };
const render = () => JSON.stringify(ArtifactPreview({ card }));
afterEach(() => { vi.useRealTimers(); ui.source = null; ui.value = null; });

it.each(["cancel", "replace", "blur", "background", "expire"])("removes the complete verified preview on %s", async change => {
  vi.useFakeTimers();
  const controller = new AbortController();
  expect(render()).not.toContain(preview.text);
  ui.source = {
    response: preview, signal: controller.signal, requestStarted: performance.now(), serverNowMs: nowMs,
    expected: { ...preview.signing, kind: "PLAN", generation: 4, revision: preview.revision, digest: preview.digest },
  };
  expect(render()).not.toContain(preview.text);
  const cleanup = ui.effect();
  await vi.advanceTimersByTimeAsync(1);
  const shown = render();
  for (const value of [preview.text, preview.revision, preview.digest]) expect(shown).toContain(value);
  for (const value of ["numberOfLines", "onPress", preview.signing.nonce, preview.signing.keyId]) expect(shown).not.toContain(value);
  if (change === "cancel") controller.abort();
  if (change === "replace") ui.source = { ...ui.source, response: null };
  if (change === "blur") ui.blur();
  if (change === "background") ui.background("inactive");
  if (change === "expire") await vi.advanceTimersByTimeAsync(15000);
  expect(render()).not.toContain(preview.text);
  cleanup();
  expect(vi.getTimerCount()).toBe(0);
});
