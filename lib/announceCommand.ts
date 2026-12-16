import { AccessibilityInfo } from "react-native";

/** Only pass localized UI feedback, never the command or a raw server error. */
export function announceCommand(message: string) {
  try {
    AccessibilityInfo.announceForAccessibility(message);
  } catch {
    // A failed native announcement must not turn an accepted command into a retry.
  }
}
