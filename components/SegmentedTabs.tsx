import { Pressable, Text, useWindowDimensions, View } from "react-native";
import * as Haptics from "expo-haptics";
import { planTabRow, TAB_GAP, TAB_LETTER_SPACING } from "../lib/tabRow";
import { useTheme } from "../lib/useTheme";

interface Option<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface SegmentedTabsProps<T extends string> {
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
}

/**
 * Flat segmented control with a high-contrast selected action.
 */
export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
}: SegmentedTabsProps<T>) {
  const { colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  // All tabs on one line; large text has a planned second form. 40: the sides of the row, outside and inside. 240: a frame without a width yet.
  const plan = planTabRow(options, Math.max(240, width - 40), fontScale);
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: plan.columns ? "wrap" : "nowrap",
        padding: 4,
        gap: TAB_GAP,
        backgroundColor: colors.selected,
        borderRadius: 14,
        marginHorizontal: 16,
        marginBottom: 16,
      }}
    >
      {options.map((opt, index) => {
        const active = value === opt.value;
        const inner = (
          <View
            style={{
              flexDirection: plan.beside ? "row" : "column",
              flexGrow: 1,
              minHeight: 48,
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              paddingVertical: 8,
              paddingHorizontal: plan.side,
            }}
          >
            <Text
              style={{
                fontSize: plan.fontSize,
                fontWeight: "600",
                fontFamily: "Inter_600SemiBold",
                letterSpacing: plan.caps ? TAB_LETTER_SPACING : 0,
                textTransform: plan.caps ? "uppercase" : "none",
                color: active ? colors.onPrimary : colors.textSecondary,
                flexShrink: 1,
                textAlign: "center",
              }}
            >
              {opt.label}
            </Text>
            {opt.count !== undefined && (
              <View
                style={{
                  minWidth: 18,
                  minHeight: 18,
                  paddingHorizontal: 5,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 9,
                  backgroundColor: active ? "transparent" : colors.surface,
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: "700",
                    fontFamily: "Inter_700Bold",
                    color: active ? colors.onPrimary : colors.textSecondary,
                  }}
                >
                  {opt.count}
                </Text>
              </View>
            )}
          </View>
        );

        return (
          <Pressable
            key={opt.value}
            accessibilityRole="tab"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected: active }}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onChange(opt.value);
            }}
            style={{
              flexGrow: plan.tabs[index]!.grow,
              flexShrink: 0,
              flexBasis: plan.tabs[index]!.minWidth,
              minWidth: plan.tabs[index]!.minWidth,
              borderRadius: 10,
              overflow: "hidden",
              backgroundColor: active ? colors.buttonPrimary : "transparent",
            }}
          >
            {inner}
          </Pressable>
        );
      })}
    </View>
  );
}
