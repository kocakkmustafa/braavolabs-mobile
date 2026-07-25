import { Pressable, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { colors } from "../lib/theme";

interface FilterPillsProps<T extends string> {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  /**
   * Optional mapper from the raw option value (often a backend enum like
   * "ACTIVE") to the localized, human-readable label shown on the chip.
   * When omitted the raw option is rendered verbatim (back-compat).
   */
  renderLabel?: (opt: T) => string;
}

/**
 * Horizontally-scrollable filter chips. Active pill: cyan-tinted
 * fill + brand-cyan border. Inactive: faint white surface. Mirrors
 * `.bv-fpill` from the design.
 */
export function FilterPills<T extends string>({
  options,
  value,
  onChange,
  renderLabel,
}: FilterPillsProps<T>) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // flexGrow: 0 is load-bearing. A horizontal ScrollView dropped into a
      // flex column stretches to eat the leftover vertical space — it only
      // scrolls sideways, so nothing bounds its height. On the Company
      // surface that pushed the first workspace row ~245pt down the screen
      // (seen live 2026-07-25, iPhone 17 Pro Max). This belongs on the
      // ScrollView's OWN style, not contentContainerStyle — the container
      // style cannot constrain the scroller itself.
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}
    >
      {options.map((opt) => {
        const active = value === opt;
        const label = renderLabel ? renderLabel(opt) : opt;
        return (
          <Pressable
            key={opt}
            onPress={() => {
              Haptics.selectionAsync();
              onChange(opt);
            }}
            // WCAG 2.5.8 — 44px minimum touch target. The pill itself is
            // ~34px tall, so pad the hit area to clear the threshold.
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={label}
          >
            <View
              style={{
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: active
                  ? "rgba(59,130,246,0.45)"
                  : "rgba(255,255,255,0.08)",
                backgroundColor: active
                  ? "rgba(59,130,246,0.06)"
                  : "rgba(255,255,255,0.02)",
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "500",
                  fontFamily: "Inter_500Medium",
                  letterSpacing: 0.2,
                  color: active ? colors.cyanLight : colors.textSecondary,
                }}
              >
                {label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
