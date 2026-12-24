import { useTheme } from "../lib/useTheme";
import { MaterialIcons } from "@expo/vector-icons";
import { ComponentProps } from "react";
import { useLocale } from "../lib/i18n";
import { layoutIsRtl } from "../lib/layoutDirection";
import { iconMirrorStyle } from "../lib/iconDirection";

type MIName = ComponentProps<typeof MaterialIcons>["name"];

/**
 * The design ships Google's Material Symbols Outlined font (loaded
 * via `<link rel="stylesheet">` on web). We can't pull a remote
 * stylesheet at runtime on native, so we substitute MaterialIcons
 * (filled) from @expo/vector-icons. Same pictograms, slightly heavier
 * weight — good enough for parity at 16–24px.
 *
 * Pass the same web names (snake_case). For names that don't map by
 * a simple "_" → "-" rewrite, override here.
 */
const NAME_OVERRIDES: Record<string, MIName> = {
  // Common
  chevron_right: "chevron-right",
  chevron_left: "chevron-left",
  arrow_back: "arrow-back",
  arrow_forward: "arrow-forward",
  arrow_upward: "arrow-upward",
  arrow_downward: "arrow-downward",
  more_horiz: "more-horiz",
  more_vert: "more-vert",
  open_in_new: "open-in-new",

  // Status / pictograms
  play_circle: "play-circle-filled",
  pause_circle: "pause-circle-filled",
  play_arrow: "play-arrow",
  check_circle: "check-circle",
  check_box: "check-box",
  check_box_outline_blank: "check-box-outline-blank",
  task_alt: "task-alt",
  done_all: "done-all",
  verified_user: "verified-user",
  mark_email_read: "mark-email-read",

  // Layout / structure
  space_dashboard: "space-dashboard",
  account_tree: "account-tree",
  account_circle: "account-circle",
  smart_toy: "smart-toy",
  format_list_bulleted: "format-list-bulleted",
  filter_list: "filter-list",
  edit_note: "edit-note",
  query_stats: "query-stats",
  menu_book: "menu-book",
  auto_awesome: "auto-awesome",

  // Indicators
  trending_up: "trending-up",
  trending_down: "trending-down",
  warning_amber: "warning-amber",
  error_outline: "error-outline",
  info_outline: "info-outline",
  add_alert: "add-alert",
  rocket_launch: "rocket-launch",

  // Notifications
  notifications_none: "notifications-none",
  notifications_active: "notifications-active",
  notifications_off: "notifications-off",

  // Misc
  visibility_off: "visibility-off",
  credit_card: "credit-card",
  content_copy: "content-copy",
  exit_to_app: "exit-to-app",
};

interface IconProps {
  name: string;
  size?: number;
  color?: string;
}

// Resolve the default tint on every appearance change.
export function Icon({ name, size = 20, color }: IconProps) {
  const { colors } = useTheme();
  const resolved =
    NAME_OVERRIDES[name] ??
    ((name.replace(/_/g, "-") as MIName) || ("help" as MIName));
  return <MaterialIcons name={resolved} size={size} color={color ?? colors.textPrimary} style={iconMirrorStyle(name, layoutIsRtl(useLocale()))} />;
}
