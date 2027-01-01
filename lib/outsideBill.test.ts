import { describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";
import { outsideBills } from "./inboxModel";
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} } }));

// A paid connector's action is billed by the outside service itself: both waiting cards say so.
// Like approvalsQueueCard.test.ts these run the ApprovalCard function body; this is no device proof.
const nodes = (node: any, out: any[] = []): any[] => {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((n) => nodes(n, out)); return out; }
  out.push(node);
  nodes(node.props?.children, out);
  return out;
};
const find = (node: any, id: string) => nodes(node).find((n) => n.props?.approval?.id === id);
const connector = { metadata: { toolName: "mcp_video_render" }, amountUsd: 4 };
const screens = [["home", "app/(tabs)/index.tsx", "dashboard"], ["approvals", "app/(tabs)/approvals.tsx", "queue"]] as const;

/** Whether the card of this row draws the sentence. */
async function says([, file, name]: readonly [string, string, "queue" | "dashboard"], row: object) {
  const h: any = screenHarness(resolve(process.cwd(), file), "mobile", name);
  h.row = { ...h.row, type: "SPEND", description: "Render the video", ...row };
  await h.mount();
  h.render();
  const el = find(h.tree, h.row.id);
  return nodes(el.type(el.props)).some((n) => n.props?.children === "approvals.outsideBill");
}

describe.each(screens)("the %s card and the bill of an outside service", (...screen) => {
  it("says it for a connector action with an amount", async () => {
    expect(await says(screen, connector)).toBe(true);
    expect(await says(screen, { ...connector, amountUsd: "0.25" })).toBe(true);
  });

  it("says nothing on other cards", async () => {
    for (const row of [
      { amountUsd: 4 },
      { metadata: { toolName: "send_email" }, amountUsd: 4 },
      { ...connector, amountUsd: null },
      { ...connector, amountUsd: 0 },
    ]) expect(await says(screen, row)).toBe(false);
  });
});

it.each(screens)("the %s card says nothing once there is nothing left to approve", async (_name, file, name) => {
  const h: any = screenHarness(resolve(process.cwd(), file), "mobile", name);
  h.row = { ...h.row, type: "SPEND", ...connector };
  await h.mount();
  h.render();
  const el = find(h.tree, h.row.id);
  for (const status of ["APPROVED", "REJECTED", "EXPIRED"]) {
    const drawn = el.type({ ...el.props, approval: { ...el.props.approval, status } });
    expect(nodes(drawn).some((n) => n.props?.children === "approvals.outsideBill"), status).toBe(false);
  }
});

describe("which approval an outside service bills", () => {
  it("only a connector action, and an amount that cannot be read does not silence it", () => {
    const bills = (toolName: unknown, amountUsd: unknown) => outsideBills({ metadata: { toolName }, amountUsd } as any);
    expect(bills("mcp_a", "?")).toBe(true);
    for (const amount of [undefined, null, 0, "0", ""]) expect(bills("mcp_a", amount)).toBe(false);
    for (const tool of [undefined, 7, "computer.click.v1", "x_mcp_a"]) expect(bills(tool, 4)).toBe(false);
    expect(outsideBills({ amountUsd: 4 } as any)).toBe(false);
  });

  it("the sentence stands in every language of the app", () => {
    const said = SUPPORTED_LOCALES.map((locale) => { setLocale(locale, { persist: false }); return t("approvals.outsideBill"); });
    setLocale("en", { persist: false });
    expect(said).not.toContain("approvals.outsideBill");
    expect(new Set(said).size).toBe(said.length);
  });
});
