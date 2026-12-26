import { Pressable, Text, useWindowDimensions, View } from "react-native";
import * as Haptics from "expo-haptics";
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
  // A tab is at least as wide as the longest word of all of them, so a name breaks between words and never inside one.
  // Larger text puts fewer tabs beside each other, down to one below the other. 20: the sides of a tab. 40: of the row.
  const longest = Math.max(0, ...options.flatMap(opt => opt.label.split(/\s+/).map(word => word.length)));
  const row = width - 40;
  const wanted = Math.ceil(longest * 9 * fontScale) + 20;
  const small = wanted > row; // Capitals are wider: without them a long word still has room alone in the row.
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        padding: 4,
        gap: 4,
        backgroundColor: colors.selected,
        borderRadius: 14,
        marginHorizontal: 16,
        marginBottom: 16,
      }}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        const inner = (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              minHeight: 48,
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              paddingVertical: 8,
              paddingHorizontal: 10,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                fontFamily: "Inter_600SemiBold",
                letterSpacing: small ? 0 : 0.4,
                textTransform: small ? "none" : "uppercase",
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
              flex: 1,
              minWidth: Math.min(Math.max(96, wanted), row),
              borderRadius: 10,
              overflow: "hidden",
            }}
          >
            {active ? (
              <View style={{ backgroundColor: colors.buttonPrimary }}>
                {inner}
              </View>
            ) : (
              inner
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
