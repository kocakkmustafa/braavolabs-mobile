import { Pressable, Text, View } from "react-native";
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
  return (
    <View
      style={{
        flexDirection: "row",
        padding: 4,
        gap: 4,
        backgroundColor: colors.selected,
        borderWidth: 1,
        borderColor: colors.glassBorder,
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
                letterSpacing: 0.4,
                textTransform: "uppercase",
                color: active ? colors.onPrimary : colors.textSecondary,
              }}
            >
              {opt.label}
            </Text>
            {opt.count !== undefined && (
              <View
                style={{
                  minWidth: 18,
                  height: 18,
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
            onPress={() => {
              Haptics.selectionAsync();
              onChange(opt.value);
            }}
            style={{
              flex: 1,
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
