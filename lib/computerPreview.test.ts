import { createHash } from "node:crypto";
import { it, expect, vi, afterEach } from "vitest";
import { openComputerPreview, type Binding, type SyntheticReview } from "./computerPreview";
import type { Approval } from "./inboxModel";
import { ComputerPreview } from "../components/ComputerPreview";

const ui = vi.hoisted(() => ({
  value: null as unknown,
  source: null as SyntheticReview | null,
  effect: () => () => {},
  blur: () => {},
  background: (_s: string) => {},
  update: () => {},
  unsubscribe: vi.fn(),
  generation: 1,
}));
vi.mock("react", () => ({
  createContext: () => ({}),
  useContext: () => ui.source,
  useEffect: () => {},
  useLayoutEffect: (fn: typeof ui.effect) => {
    ui.effect = fn;
  },
  useState: () => [
    ui.value,
    (v: unknown) => {
      ui.value = v;
    },
  ],
}));
vi.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Image: "Image",
  AppState: {
    currentState: "active",
    addEventListener: (_: string, fn: typeof ui.background) => {
      ui.background = fn;
      return { remove() {} };
    },
  },
}));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Circle: "Circle", Rect: "Rect" }));
vi.mock("expo-router", () => ({
  useNavigation: () => ({
    isFocused: () => true,
    addListener: (_: string, fn: typeof ui.blur) => {
      ui.blur = fn;
      return () => {};
    },
  }),
}));
vi.mock("./store", () => ({
  getAuthSessionSnapshot: () => owner(),
  useAppStore: {
    subscribe: (fn: typeof ui.update) => {
      ui.update = fn;
      return ui.unsubscribe;
    },
  },
}));
vi.mock("expo-crypto", () => ({ digest: async () => new ArrayBuffer(0), CryptoDigestAlgorithm: { SHA256: "SHA-256" } }));
vi.mock("./api", () => ({ api: {} }));
vi.mock("../components/ApprovalPhone", () => ({ approvalPhone: { read: () => null }, useApprovalPhone: () => null }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (k: string) => k }));
const owner = () => ({
  generation: ui.generation,
  userId: "user",
  tenantId: "tenant",
  token: "synthetic",
});
const bytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAAAAACY1YFAAAAAGklEQVR4nGNQQAMMGAIP0ABFAgFgQJIAFAAAoJxp4axbWqUAAAAASUVORK5CYII=",
  "base64",
);
const proof: Binding = {
  ...{ userId: "user", tenantId: "tenant" },
  deviceId: "phone",
  keyId: "key",
  phoneSessionId: "paired",
  ownerSessionId: "host",
  nonce: "n".repeat(32),
  approvalId: "p16_11111111-1111-4111-8111-111111111111",
  runId: "waiting",
  pipelineId: "pipeline",
  companyId: "company",
  relaySessionId: "relay",
  computerSessionId: "computer",
  localTaskId: "task",
  localActionId: "action",
  computerId: "machine",
  connectionId: "connection",
  sessionId: "work",
  assignmentRunId: "running",
  stepId: "step",
  attemptMs: 1,
  assignmentRevision: 2,
  revision: 3,
  windowId: 4,
  capturedAtMs: 9000,
  expiresAtMs: 15000,
  grantExpiresAtMs: 12000,
  bundleId: "synthetic.app",
  actionHash: "v1:" + "a".repeat(64),
  pngSha256: createHash("sha256").update(bytes).digest("hex"),
  x: 11,
  y: 7,
  pointsWidth: 16,
  pointsHeight: 10,
  op: "click",
  windowTitle: "List",
  background: false,
};
const card: Approval = {
  id: proof.approvalId,
  runId: "waiting",
  status: "PENDING",
  metadata: {},
  description: "private",
  amountUsd: null,
  createdAt: "",
  expiresAt: new Date(12000).toISOString(),
  run: { id: "waiting", pipeline: { id: "pipeline", company: { id: "company" } } },
};
function setup() {
  const stop = new AbortController(),
    pair = new AbortController();
  const png = new Uint8Array(bytes);
  const frame = { binding: { ...proof }, png };
  const source = {
    phone: {
      ...owner(),
      active: () => true,
      enrolled: () => true,
      signal: pair.signal,
      handle: () => null,
      credential: () => ({ deviceId: "phone", keyId: "key" }),
    },
    signal: stop.signal,
    current: (): Binding | null => proof,
    secureTransport: () => true,
    serverNowMs: 10000,
    requestStarted: performance.now(),
    take: vi.fn(() => frame),
  };
  return { source, stop, pair, frame, png };
}
afterEach(() => {
  vi.useRealTimers();
  ui.value = null;
  ui.source = null;
  ui.generation = 1;
  vi.clearAllMocks();
});
it.each(Object.keys(proof))("rejects substituted %s and wipes transferred bytes", (key) => {
  const { source, frame, png } = setup();
  Object.assign(frame.binding, { [key]: "other" });
  expect(openComputerPreview(source, card, owner)).toBeNull();
  expect(png.some(Boolean)).toBe(false);
});
it("rejects wrong card before consuming and never replays", () => {
  const { source, png } = setup();
  for (const patch of [
    { id: "other" },
    { run: undefined },
    { status: "APPROVED" as const },
    { expiresAt: null },
    { metadata: { toolName: "other" } },
  ])
    expect(openComputerPreview(source, { ...card, ...patch }, owner)).toBeNull();
  expect(source.take).not.toHaveBeenCalled();
  expect(openComputerPreview(source, card, owner)?.remaining()).toBeGreaterThan(0);
  expect(png.some(Boolean)).toBe(false);
  expect(openComputerPreview(source, card, owner)).toBeNull();
});
it("requires independent proof, secure transport and exact synthetic bytes", () => {
  const { source, png } = setup();
  for (const patch of [
    { current: () => null },
    { secureTransport: () => false },
    { serverNowMs: 12000 },
    { requestStarted: Infinity },
    { current: () => ({ ...proof, x: 16 }) },
    { current: () => ({ ...proof, windowTitle: 5 as never }) },
    { current: () => ({ ...proof, background: "no" as never }) },
  ])
    expect(openComputerPreview({ ...source, ...patch }, card, owner)).toBeNull();
  expect(source.take).not.toHaveBeenCalled();
  png[0] ^= 1;
  expect(openComputerPreview(source, card, owner)).toBeNull();
  expect(png.some(Boolean)).toBe(false);
});
it("draws only the picture of the click the person is asked about", () => {
  const { app, windowId, windowTitle, x, y, pointsWidth, pointsHeight, background, pngSha256, actionHash } = { ...proof, app: proof.bundleId };
  const click = { app, windowId, windowTitle, x, y, pointsWidth, pointsHeight, background, pngSha256, actionHash };
  const { source } = setup();
  ui.source = source;
  ComputerPreview({ card, expects: click });
  const dispose = ui.effect();
  expect(JSON.stringify(ComputerPreview({ card, expects: click }))).toContain("Circle");
  for (const key of Object.keys(click)) {
    expect(ComputerPreview({ card, expects: { ...click, [key]: "other" } }), key).toBeNull();
  }
  (dispose as () => void)();
});
it.each(["cancel", "pair", "blur", "background", "inactive", "expire", "session", "revision"])(
  "drops preview on %s",
  (event) => {
    vi.useFakeTimers();
    const { source, pair, stop } = setup();
    const render = () => JSON.stringify(ComputerPreview({ card }));
    expect(render()).not.toContain("Svg");
    ui.source = source;
    render();
    const dispose = ui.effect();
    expect(render()).toContain("Circle");
    expect(render()).not.toMatch(/private|iVBOR|waiting|nonce/);
    if (event === "cancel") stop.abort();
    else if (event === "pair") pair.abort();
    else if (event === "blur") ui.blur();
    else if (event === "expire") vi.advanceTimersByTime(2000);
    else if (event === "session") {
      ui.generation++;
      ui.update();
    } else if (event === "revision") {
      source.current = () => ({ ...proof, revision: 4 });
      ui.update();
    } else ui.background(event);
    expect(ui.value).toBeNull();
    expect(render()).not.toContain("Svg");
    dispose();
    expect(ui.unsubscribe).toHaveBeenCalledTimes(1);
  },
);

import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";

it("routes a paired row without tool metadata away from generic decisions and description", async () => {
  const h: any = screenHarness(
    resolve(process.cwd(), "app/(tabs)/approvals.tsx"),
    "mobile",
    "queue",
  );
  h.row = { ...h.row, ...card };
  await h.mount();
  h.render();
  function find(n: any): any {
    if (Array.isArray(n)) return n.map(find).find(Boolean);
    if (!n?.props) return;
    if (n.props.approval?.id === card.id) return n;
    return find(n.props.children);
  }
  const node = find(h.tree);
  const drawn = node.type(node.props);
  expect(drawn.props.children.props.card.id).toBe(card.id);
  expect(JSON.stringify(drawn)).not.toMatch(/approvals\.(approve|deny)|sendAnswer/);
});
