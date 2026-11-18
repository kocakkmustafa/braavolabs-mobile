/**
 * Drawer IA (design v2 — K-B: drawer replaces the tab bar, big release).
 *
 * Pure data + matching logic so the shell layout stays thin and the IA is
 * unit-testable. PRIMARY = the companion product surfaces (comp 07); the
 * WORKSPACE group keeps every pre-v2 tab reachable until UM3 folds them into
 * Company/Code — retiring navigation before its replacement ships would be
 * function loss, not design.
 *
 * `route` is what we push (group segments included); `match` is what
 * usePathname() reports (group segments stripped by expo-router).
 */

export type DrawerGroup = "primary" | "workspace";

export interface DrawerItem {
  key: string;
  /** Href pushed on tap. */
  route: string;
  /** Pathname prefix that marks this item active. */
  match: string;
  /** i18n label key (must exist in all six locales). */
  labelKey: string;
  group: DrawerGroup;
}

export const DRAWER_ITEMS: readonly DrawerItem[] = [
  { key: "chat", route: "/chat", match: "/chat", labelKey: "drawer.chat", group: "primary" },
  { key: "company", route: "/(tabs)/companies", match: "/companies", labelKey: "drawer.company", group: "primary" },
  { key: "code", route: "/companion", match: "/companion", labelKey: "drawer.code", group: "primary" },
  { key: "settings", route: "/settings", match: "/settings", labelKey: "drawer.settings", group: "primary" },
  { key: "dashboard", route: "/(tabs)", match: "/", labelKey: "tab.dashboard", group: "workspace" },
  { key: "workflows", route: "/(tabs)/workflows", match: "/workflows", labelKey: "tab.workflows", group: "workspace" },
  { key: "approvals", route: "/(tabs)/approvals", match: "/approvals", labelKey: "tab.approvals", group: "workspace" },
  { key: "more", route: "/(tabs)/more", match: "/more", labelKey: "tab.more", group: "workspace" },
];

/**
 * Rows the drawer list renders. Chat / Company / Code live in the drawer's
 * top tab strip and Settings in the footer gear (DrawerExtras), so listing
 * them again as rows made every destination reachable twice (BRA-UI-05).
 * DRAWER_ITEMS stays whole: it still names the header label for any route.
 */
export const DRAWER_LIST_ITEMS: readonly DrawerItem[] = DRAWER_ITEMS.filter((i) => i.group === "workspace");

/**
 * Active test: exact for "/", prefix elsewhere so detail routes keep their
 * parent lit ("/companion/abc" → Code). Longest-prefix disambiguation is not
 * needed while no match is a prefix of another (asserted by tests).
 */
export function isItemActive(pathname: string, item: DrawerItem): boolean {
  if (item.match === "/") return pathname === "/" || pathname === "/index";
  return pathname === item.match || pathname.startsWith(`${item.match}/`);
}

/**
 * Whether `route` (as pushed, group segments included) is the screen already
 * shown at `pathname` (group segments stripped). Used so tapping the current
 * destination only closes the drawer instead of stacking a duplicate.
 */
export function isRouteActive(pathname: string, route: string): boolean {
  const target = route.replace(/\/\([^/]+\)/g, "").replace(/\?.*$/, "") || "/";
  if (target === "/") return pathname === "/" || pathname === "/index";
  return pathname === target || pathname.startsWith(`${target}/`);
}

/** The label the floating header shows for the current route (null → app name). */
export function activeLabelKey(pathname: string): string | null {
  for (const item of DRAWER_ITEMS) {
    if (isItemActive(pathname, item)) return item.labelKey;
  }
  return null;
}
