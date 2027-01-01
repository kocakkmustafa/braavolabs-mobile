import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTabDecisions } from "./tabDecisions";
import { bindApprovalTap } from "./approvalTarget";
import ApprovalRoute from "../app/approval/[id]";
import { executionCopy } from "./executionResultCopy";
import { externalCopy } from "./externalAutomationCopy";

const ui = vi.hoisted(() => ({
  id: "a", app: "active", tap: null as string | null,
  owner: { userId: "u", tenantId: "t", generation: 1, token: "synthetic" },
  decisions: null as unknown as ReturnType<typeof createTabDecisions>,
  phone: null as import("./approvalRecipient").PhoneSession | null,
  lifetime: new AbortController(), paired: vi.fn(), hold: vi.fn(), verify: vi.fn(), read: vi.fn(), push: vi.fn(), state: [] as unknown[], index: 0,
  visible: { current: null }, focus: () => () => {}, change: (_: string) => {},
}));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn, useRef: () => ui.visible, useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  useState(initial: unknown) {
    const i = ui.index++;
    if (!(i in ui.state)) ui.state[i] = typeof initial === "function" ? initial() : initial;
    return [ui.state[i], (value: unknown) => { ui.state[i] = value; }];
  },
}));
vi.mock("react-native", () => ({
  ScrollView: "ScrollView", Text: "Text", View: "View", Platform: { OS: "ios" },
  AppState: { get currentState() { return ui.app; }, addEventListener: (_: string, fn: typeof ui.change) => {
    ui.change = fn; return { remove() {} };
  } },
}));
vi.mock("expo-router", () => ({
  Redirect: "Redirect", useNavigation: () => ({ isFocused: () => true }), useRouter: () => ({ push: ui.push }),
  useFocusEffect: (fn: typeof ui.focus) => { ui.focus = fn; }, useLocalSearchParams: () => ({ id: ui.id, tap: ui.tap }),
}));
vi.mock("./store", () => ({
  getTabDecisions: () => ui.decisions, getAuthSessionSnapshot: () => ({ ...ui.owner }),
  isAuthSessionCurrent: (o: typeof ui.owner) => o.generation === ui.owner.generation,
  useAppStore: (select: Function) => select({ ...ui.owner, sessionGeneration: ui.owner.generation, user: { id: ui.owner.userId } }),
}));
vi.mock("./approvalTarget", async importOriginal => ({
  ...await importOriginal<typeof import("./approvalTarget")>(), APPROVAL_PUSH_DETAIL: true,
}));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => ui.phone }));
vi.mock("./approvalRecipient", async importOriginal => ({
  ...await importOriginal<typeof import("./approvalRecipient")>(), readRecipientTarget: ui.read, verifyRecipient: ui.verify,
}));
vi.mock("./api", () => ({ api: {} }));
vi.mock("./useDisclosureLink", () => ({ useDisclosureLink: () => ({ isCurrentVisit: () => true }) }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ getLocale: () => "en", useT: () => (k: string) => k, t: (k: string, v?: { site?: string }) => (v?.site ? `${k} ${v.site}` : k) }));
vi.mock("../components/ExternalAutomationPanel", () => ({ HeldControls: "HeldControls" }));
vi.mock("../app/(tabs)/approvals", () => ({ ApprovalCard: "ApprovalCard" }));
vi.mock("../components/ComputerClick", () => ({ ComputerClick: "ComputerClick" }));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("../components/SaidLine", () => ({ SaidLine: "Text" }));
vi.mock("../components/BackHeader", () => ({ BackHeader: "BackHeader" }));

const row = { id: "a", runId: "r", status: "PENDING" };
beforeEach(() => {
  ui.state = [];
  ui.index = 0;
  ui.visible.current = null;
  ui.decisions = createTabDecisions();
  ui.read.mockReset().mockResolvedValue(row);
  ui.push.mockReset();
  ui.owner = { userId: "u", tenantId: "t", generation: 1, token: "synthetic" };
  ui.lifetime = new AbortController();
  ui.phone = { userId: "u", tenantId: "t", generation: 1, active: () => true, enrolled: () => true, signal: ui.lifetime.signal, handle: () => null };
  ui.verify.mockReset().mockResolvedValue({ approvalId: "a", runId: "r", companyId: "c", pipelineId: "p" });
  ui.tap = bindApprovalTap("a", ui.owner);
});

function render(index = 0) {
  ui.index = 0;
  const target = ApprovalRoute();
  if (target.type === "Redirect") return null;
  const tree = target.type(target.props);
  return tree.props.children[1].props.children[index];
}

it.each([{ userId: "other" }, { tenantId: "other" }, { generation: 2 }, { token: "" }])(
  "rejects a route mounted by a different owner %#", change => {
    Object.assign(ui.owner, change);
    expect(render()).toBeNull();
    expect(ui.read).not.toHaveBeenCalled();
  });

it.each(["blur", "background", "settled", "rotation", "other tap", "phone revoked"])("invalidates a visible card on %s", async cause => {
  render();
  const leave = ui.focus();
  await Promise.resolve();
  const card = render();
  expect(card.props.approval).toEqual(row);
  expect(card.props.kind).toBe("open");
  if (cause === "phone revoked") ui.lifetime.abort();
  if (cause === "blur") leave();
  if (cause === "background") ui.change("background");
  if (cause === "settled") ui.decisions.commit("a");
  if (cause === "rotation") ui.owner.token = "rotated";
  if (cause === "other tap") {
    bindApprovalTap("b", ui.owner);
    bindApprovalTap("a", ui.owner);
  }
  await card.props.onOpen();
  expect(ui.push).not.toHaveBeenCalled();
  expect(render()?.props.approval).toBeUndefined();
  leave();
});

it("hides a late pending read after server expiry and rechecks on return", async () => {
  render();
  const leave = ui.focus();
  ui.decisions.commit("a", true);
  await Promise.resolve();
  expect(render().props.approval).toBeUndefined();
  ui.change("background");
  ui.change("active");
  await Promise.resolve();
  expect(render().props.approval).toBeUndefined();
  ui.read.mockResolvedValue({ ...row, status: "EXPIRED" });
  ui.change("active");
  await Promise.resolve();
  // #660 does not authorize expired paired targets. History remains separate.
  expect(render().props.approval).toBeUndefined();
  leave();
});

it("refuses an ordinary session without separate phone authority", () => {
  ui.phone = null;
  expect(render()).toBeNull();
  expect(ui.read).not.toHaveBeenCalled();
});

it.each(["allowed", "denied", "replaced", "revoked", "settled", "blur", "account"])(
  "rechecks proof on open and ignores late or repeated presses %s", async cause => {
    render();
    const leave = ui.focus();
    await Promise.resolve();
    const card = render();
    if (cause === "denied") ui.verify.mockResolvedValueOnce(null);
    const pending = card.props.onOpen();
    void card.props.onOpen();
    if (cause === "revoked") ui.lifetime.abort();
    if (cause === "replaced") bindApprovalTap("a", ui.owner);
    if (cause === "settled") ui.decisions.commit("a");
    if (cause === "blur") leave();
    if (cause === "account") ui.owner.generation++;
    await pending;
    expect(ui.verify).toHaveBeenCalledTimes(1);
    expect(ui.push.mock.calls).toEqual(cause === "allowed" ? [["/runs/r"]] : []);
    expect(render()?.props.approval).toBeUndefined();
    leave();
  });

vi.mock("./signedStop", () => ({ holdStop: ui.hold }));
it("asks to hold a Stop only for a delivery the phone has just verified", async () => {
  ui.id = "p16_" + "d".repeat(36);
  ui.hold.mockReset();
  try {
    for (const delivery of [null, { runId: "pr16_x" }]) {
      ui.tap = bindApprovalTap(ui.id, ui.owner);
      ui.state = [];
      ui.paired.mockReset().mockResolvedValue(delivery && { text: "review", binding: "pin", expiresAtMs: Date.now() + 60000, delivery });
      render();
      const leave = ui.focus();
      await Promise.resolve();
      leave();
      if (!delivery) expect(ui.hold).not.toHaveBeenCalled();
      else expect(ui.hold).toHaveBeenCalledExactlyOnceWith(delivery, ui.owner, ui.phone);
    }
  } finally { ui.id = "a"; }
});

vi.mock("./pairedReview", () => ({ readPairedChange: ui.paired }));
it.each(["stalled", "changed"])("clears paired data on %s renewal", async fault => {
  vi.useFakeTimers();
  try {
    ui.id = "p16_" + "a".repeat(36);
    ui.tap = bindApprovalTap(ui.id, ui.owner);
    const snapshot = { text: "verified change", expiresAtMs: Date.now() + 60000, binding: "original" };
    ui.paired.mockReset().mockResolvedValueOnce(snapshot).mockReturnValue(fault === "stalled"
      ? new Promise(() => {}) : Promise.resolve({ ...snapshot, binding: "different" }));
    render();
    const leave = ui.focus();
    await Promise.resolve();
    expect(render().props).toEqual({ dir: "ltr", text: "verified change" });
    expect(ui.read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(fault === "changed" ? 5000 : 10000);
    expect(render().props.children).toBe("common.linkFailed");
    ui.paired.mockResolvedValueOnce(snapshot);
    ui.change("background");
    ui.change("active");
    await Promise.resolve();
    expect(render().props.children).toBe("common.linkFailed");
    leave();
  } finally {
    ui.id = "a";
    vi.useRealTimers();
  }
});

it("does not reopen an initially unverified attempt on foreground", async () => {
  try {
    ui.id = "p16_" + "b".repeat(36);
    ui.tap = bindApprovalTap(ui.id, ui.owner);
    ui.paired.mockReset().mockResolvedValueOnce(null);
    render();
    const leave = ui.focus();
    await Promise.resolve();
    ui.change("background");
    ui.change("active");
    await Promise.resolve();
    expect(ui.paired).toHaveBeenCalledTimes(1);
    expect(render().props.children).toBe("common.linkFailed");
    leave();
  } finally {
    ui.id = "a";
  }
});

it("asks for a site permission in words and drops them with the decision", async () => {
  ui.id = "p16_" + "d".repeat(36);
  ui.tap = bindApprovalTap(ui.id, ui.owner);
  ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
  const decide = vi.fn(async (_choice, eligible) => eligible());
  ui.paired.mockReset().mockResolvedValue({ text: "review", binding: "pin", expiresAtMs: Date.now() + 60000, decide,
    execution: null, site: { origin: "https://example.org", duration: "task" } });
  render();
  const leave = ui.focus();
  try {
    await Promise.resolve();
    const [notice, approve] = render(1).props.children;
    expect(notice.props.children).toContain("pair.siteTask");
    expect(notice.props.children).toContain("https://example.org");
    expect(notice.props.children).not.toContain("pair.reviewOnly");
    await approve.props.onPress();
    expect(decide).toHaveBeenCalledExactlyOnceWith("APPROVED", expect.any(Function), undefined,
      { sent: expect.any(Function), refused: expect.any(Function) });
    expect(render().props.children).toBe("status.approved");
    expect(render(1)).toBe(false);
  } finally { leave(); ui.id = "a"; }
});

it("shows what the computer will do above the details, says what a yes means, and drops it with the decision", async () => {
  ui.id = "p16_" + "e".repeat(36);
  ui.tap = bindApprovalTap(ui.id, ui.owner);
  ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
  const decide = vi.fn(async (_choice, eligible) => eligible());
  const computer = { app: "a.b", op: "type", value: "private", x: null, y: null, target: { appName: "A", windowId: 1, windowTitle: "", field: { role: "r", label: "" } } };
  ui.paired.mockReset().mockResolvedValue({ text: "details", binding: "pin", expiresAtMs: Date.now() + 60000, decide, execution: null, computer });
  render();
  const leave = ui.focus();
  try {
    await Promise.resolve();
    const [review, details] = render().props.children;
    expect(review.props).toEqual({ review: computer });
    expect(details.props).toMatchObject({ dir: "ltr", text: "details" });
    const [notice, approve] = render(1).props.children;
    expect(notice.props.children).toContain("your computer does exactly this, once");
    await approve.props.onPress();
    expect(render().props.children).toBe("status.approved");
    expect(JSON.stringify(ui.state)).not.toContain("private");
  } finally { leave(); ui.id = "a"; }
});

// BIL-05
it("takes no yes to a click before its picture is on the screen, and always a no", async () => {
  const click = { app: "a.b", windowTitle: "private title", actionHash: "v1:x" };
  for (const choice of ["APPROVED", "REJECTED"]) {
    ui.state = [];
    ui.id = "p16_" + "f".repeat(36);
    ui.tap = bindApprovalTap(ui.id, ui.owner);
    ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
    const decide = vi.fn(async (_choice, eligible) => eligible());
    ui.paired.mockReset().mockResolvedValue({ text: "details", binding: "pin", expiresAtMs: Date.now() + 60000, decide, execution: null, click });
    render();
    const leave = ui.focus();
    try {
      await Promise.resolve();
      const [question, details] = render().props.children;
      expect(question.type).toBe("ComputerClick");
      expect(question.props.click).toBe(click);
      expect(details.props).toMatchObject({ dir: "ltr", text: "details" });
      let [notice, approve, reject] = render(1).props.children;
      expect(notice.props.children).toContain("only for this place");
      expect(approve.props.disabled).toBe(true);
      await approve.props.onPress();
      expect(decide).not.toHaveBeenCalled();
      if (choice === "APPROVED") {
        question.props.onShown(true);
        const early = render(1).props.children[1];
        expect(early.props.disabled).toBe(false);
        question.props.onShown(false); // the picture is gone again; a press that was on its way does nothing
        await early.props.onPress();
        expect(decide).not.toHaveBeenCalled();
        question.props.onShown(true);
        [, approve, reject] = render(1).props.children;
        await approve.props.onPress();
      } else await reject.props.onPress();
      expect(decide).toHaveBeenCalledExactlyOnceWith(choice, expect.any(Function), undefined, expect.anything());
      expect(render().props.children).toBe(choice === "APPROVED" ? "status.approved" : "status.rejected");
      expect(JSON.stringify(ui.state)).not.toContain("private title");
    } finally { leave(); ui.id = "a"; }
  }
});

it("allows only the refocused snapshot to decide and retires both buttons immediately", async () => {
  ui.id = "p16_" + "c".repeat(36);
  ui.tap = bindApprovalTap(ui.id, ui.owner);
  ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
  const decide = vi.fn(async (_choice, eligible) => eligible());
  ui.paired.mockReset().mockResolvedValue({ text: "review", binding: "pin", expiresAtMs: Date.now() + 60000, decide });
  render();
  const leave = ui.focus();
  await Promise.resolve();
  const stale = render(1).props.children[1];
  leave();
  const close = ui.focus();
  try {
    await Promise.resolve();
    await stale.props.onPress();
    expect(decide).not.toHaveBeenCalled();
    const [, approve, reject] = render(1).props.children;
    await Promise.all([reject.props.onPress(), approve.props.onPress()]);
    expect(decide).toHaveBeenCalledExactlyOnceWith("REJECTED", expect.any(Function), undefined,
      { sent: expect.any(Function), refused: expect.any(Function) });
    expect(render().props.children).toBe("status.rejected");
  } finally { close(); ui.id = "a"; }
});

// ONY-01 on the drawn screen, with the real decision flow behind it. `decide` is held.
describe("a decision and its screen: leaving, coming back, a lost answer", () => {
  const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  const text = () => render().props.children;
  const approved = { decision: "APPROVED" as const, decidedAtMs: 1 };
  let leave: () => void;
  // The same notification tapped again: a new tap mounts the screen anew.
  async function tapAgain() {
    ui.tap = bindApprovalTap(ui.id, ui.owner);
    ui.state = [];
    await open();
  }
  async function open() {
    render();
    leave = ui.focus();
    await tick();
  }
  async function approve(sends = true) {
    ui.id = "p16_" + "e".repeat(36);
    ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
    let answer!: (ok: boolean) => void;
    const read = vi.fn<() => Promise<typeof approved | null>>().mockResolvedValue(null);
    const decide = vi.fn((_choice, _eligible, _receipt, watch) => {
      if (sends) watch.sent(read);
      return new Promise<boolean>(resolve => { answer = resolve; });
    });
    ui.paired.mockReset().mockResolvedValue({ text: "review", binding: "pin", expiresAtMs: Date.now() + 60000, decide, execution: null });
    await tapAgain();
    render(1).props.children[1].props.onPress();
    await tick();
    return { decide, read, answer: async (ok: boolean) => { answer(ok); await tick(); } };
  }
  afterEach(() => { leave(); ui.lifetime.abort(); ui.id = "a"; });

  it("says it is on its way without buttons, then the outcome, also after a new tap", async () => {
    const w = await approve();
    leave();
    await open();
    expect(text()).toBe(executionCopy("sending"));
    expect(render(1)).toBe(false);
    expect(render(2)).toBe(false);
    await w.answer(true);
    expect(text()).toBe("status.approved");
    leave();
    await tapAgain();
    expect(text()).toBe("status.approved");
    expect(render(1)).toBe(false);
    expect(w.decide).toHaveBeenCalledTimes(1);
  });

  it("the same through the background", async () => {
    const w = await approve();
    ui.change("background");
    await w.answer(true);
    ui.change("active");
    await tick();
    expect(text()).toBe("status.approved");
    expect(w.decide).toHaveBeenCalledTimes(1);
  });

  it.each(["stayed", "left", "new tap"])("a lost answer is not known, never a failed link, and can be looked up (%s)", async how => {
    const w = await approve();
    if (how !== "stayed") leave();
    if (how === "left") await open();
    ui.paired.mockResolvedValue(null); // the server does not show the request
    await w.answer(false);
    if (how === "new tap") await tapAgain();
    expect(text()).toBe(executionCopy("unknown"));
    expect(render(1)).toBe(false);
    const check = render(2);
    expect(check.props.children).toBe(executionCopy("check"));
    // One read at a time, and nothing found leaves it as it is.
    const before = w.read.mock.calls.length;
    let found!: (r: typeof approved | null) => void;
    w.read.mockReturnValueOnce(new Promise(r => { found = r; }));
    check.props.onPress();
    check.props.onPress();
    await tick();
    expect(w.read).toHaveBeenCalledTimes(before + 1);
    expect(text()).toBe(executionCopy("unknown"));
    expect(render(2).props.children).toBe("common.loading");
    found(null);
    await tick();
    expect(text()).toBe(executionCopy("unknown"));
    w.read.mockResolvedValueOnce(approved);
    render(2).props.onPress();
    await tick();
    expect(text()).toBe("status.approved");
    expect(w.decide).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("an answer that comes while iOS holds the app inactive never draws a failed link (answered: %s)", async ok => {
    const w = await approve();
    ui.paired.mockResolvedValue(null);
    ui.app = "inactive";
    try {
      ui.change("inactive");
      await w.answer(ok);
      expect(text()).toBe("common.loading");
    } finally { ui.app = "active"; }
    ui.change("active");
    await tick();
    expect(text()).toBe(ok ? "status.approved" : executionCopy("unknown"));
    expect(w.decide).toHaveBeenCalledTimes(1);
  });

  it("looks a lost answer up by itself on the next visit", async () => {
    const w = await approve();
    ui.paired.mockResolvedValue(null);
    await w.answer(false);
    leave();
    w.read.mockResolvedValueOnce(approved);
    await open();
    expect(text()).toBe("status.approved");
    expect(w.decide).toHaveBeenCalledTimes(1);
  });

  it.each(["on the screen", "in the background"])("OTO-02: when only the time to sign a control ended %s, it says to open it again", async where => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      ui.id = "p16_" + "e".repeat(36);
      ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
      const review = (control: object | null) => ({ text: "review", binding: "pin", expiresAtMs: Date.now() + 3000, decide: vi.fn(), execution: null, control });
      for (const control of [{ action: "PAUSE", targetId: "flow" }, null]) {
        ui.paired.mockReset().mockResolvedValueOnce(review(control)).mockResolvedValue(null);
        await tapAgain();
        if (where === "in the background") ui.change("background");
        await vi.advanceTimersByTimeAsync(3001);
        if (where === "in the background") { ui.change("active"); await tick(); }
        expect(text()).toBe(control ? externalCopy("signAgain") : "common.linkFailed");
        expect(render(1)).toBe(false);
        leave();
      }
      await tapAgain();
    } finally { vi.useRealTimers(); }
  });

  it.each(["noRoom", "unreadable"])("OTO-02: held back by the budget (%s): the same review stays with the reason, and a tap answers again", async word => {
    const say = "approvals.waiting." + word;
    ui.id = "p16_" + "7".repeat(36);
    ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
    const decide = vi.fn(async (_c: unknown, _v: unknown, _r: unknown, watch: { sent(r: unknown): void; refused(say?: string): void }) => {
      watch.sent(async () => null); watch.refused(say); return false;
    });
    ui.paired.mockReset().mockResolvedValue({ text: "review", binding: "pin", expiresAtMs: Date.now() + 60000, decide, execution: null });
    await tapAgain();
    expect(JSON.stringify(render(1))).not.toContain(say);
    for (const times of [1, 2]) {
      await render(1).props.children[1].props.onPress();
      await tick();
      expect(render().props).toMatchObject({ text: "review" });
      expect(JSON.stringify(render(1))).toContain(say);
      expect(decide).toHaveBeenCalledTimes(times); // only from a tap
    }
    leave();
  });

  it("OTO-02: the same when the person left and came back before the answer about the budget", async () => {
    const say = "approvals.waiting.noRoom";
    ui.id = "p16_" + "8".repeat(36);
    ui.phone = { ...ui.phone!, confirmDecision: vi.fn() };
    let answer!: () => void;
    const decide = vi.fn((_c: unknown, _v: unknown, _r: unknown, watch: { sent(r: unknown): void; refused(say?: string): void }) => {
      watch.sent(async () => null);
      return new Promise<boolean>(resolve => { answer = () => { watch.refused(say); resolve(false); }; });
    });
    ui.paired.mockReset().mockResolvedValue({ text: "review", binding: "pin", expiresAtMs: Date.now() + 60000, decide, execution: null });
    await tapAgain();
    render(1).props.children[1].props.onPress();
    await tick();
    leave();
    await open();
    expect(text()).toBe(executionCopy("sending"));
    answer();
    await tick();
    expect(render().props).toMatchObject({ text: "review" });
    expect(JSON.stringify(render(1))).toContain(say);
    render(1).props.children[2].props.onPress();
    await tick();
    expect(decide.mock.calls.map(c => c[0])).toEqual(["APPROVED", "REJECTED"]);
    answer();
    await tick();
  });

  it("before the POST nothing is on its way, and coming back opens the review again", async () => {
    const w = await approve(false);
    leave();
    await open();
    expect(render().props).toMatchObject({ text: "review" });
    // The first answer is still being signed: this tap sends nothing and says so.
    render(1).props.children[2].props.onPress();
    await tick();
    expect(w.decide).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(render(1))).toContain("approvals.waiting.notSent");
    await w.answer(false);
    render(1).props.children[2].props.onPress();
    await tick();
    expect(w.decide.mock.calls.map(c => c[0])).toEqual(["APPROVED", "REJECTED"]);
    await w.answer(false);
  });

  it("OTO-02: a tap from which nothing was sent says so, and the next one answers", async () => {
    const w = await approve(false);
    await w.answer(false);
    expect(render().props).toMatchObject({ text: "review" });
    expect(JSON.stringify(render(1))).toContain("approvals.waiting.notSent");
    render(1).props.children[2].props.onPress();
    await tick();
    expect(w.decide.mock.calls.map(c => c[0])).toEqual(["APPROVED", "REJECTED"]);
    // The request changed or is gone meanwhile: nothing opens, and it still says that nothing was sent.
    ui.paired.mockResolvedValue(null);
    await w.answer(false);
    expect(text()).toBe("approvals.waiting.notSent");
    expect(render(1)).toBe(false);
  });

  it("OTO-02: the app was away while the person signed", async () => {
    const w = await approve(false);
    ui.change("background");
    ui.change("active");
    await tick();
    await w.answer(false);
    expect(render().props).toMatchObject({ text: "review" });
    expect(JSON.stringify(render(1))).toContain("approvals.waiting.notSent");
  });

  it("OTO-02: a lost answer that the server never recorded: the review opens again and takes a no", async () => {
    const w = await approve();
    await w.answer(false);
    expect(render().props).toMatchObject({ text: "review" });
    expect(JSON.stringify(render(1))).toContain("approvals.waiting.notRecorded");
    expect(w.decide).toHaveBeenCalledTimes(1);
    render(1).props.children[2].props.onPress();
    await tick();
    expect(w.decide.mock.calls.map(c => c[0])).toEqual(["APPROVED", "REJECTED"]);
    await w.answer(true);
    expect(text()).toBe("status.rejected");
  });
});
