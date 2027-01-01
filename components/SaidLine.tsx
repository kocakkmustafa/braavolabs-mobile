import { useEffect } from "react";
import { Text } from "react-native";
import { announceCommand } from "../lib/announceCommand";
import { useTheme } from "../lib/useTheme";

/**
 * A line that is read out when it comes up. iOS knows no live region and Android reads one only when its text changes, not
 * when it is new on the page; so it is said here on both, and it is no live region besides, or Android could say it twice.
 */
export function SaidLine({ children, strong }: { children: string; strong?: boolean }) {
  const { colors } = useTheme();
  useEffect(() => { announceCommand(children); }, [children]);
  return <Text style={{ color: colors.textPrimary, ...(strong ? { fontWeight: "700" } : {}) }}>{children}</Text>;
}
