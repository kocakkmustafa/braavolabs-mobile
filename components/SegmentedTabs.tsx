import { Pressable, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { colors, gradients } from "../lib/theme";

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
 * Pill-shaped segmented control — active segment fills with the brand
 * gradient, sits inside a translucent surface track. Mirrors the
 * design's `SegmentedTabs` component.
 */
export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
}: SegmentedTabsProps<T>) {
  return (
    <View
      style={{
        flexDirection: "row",
        padding: 4,
        gap: 4,
        backgroundColor: "rgba(255,255,255,0.04)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.06)",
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
                color: active ? colors.voidDeepest : colors.textSecondary,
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
                  backgroundColor: active
                    ? "rgba(5,8,16,0.25)"
                    : "rgba(255,255,255,0.08)",
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: "700",
                    fontFamily: "Inter_700Bold",
                    color: active ? colors.voidDeepest : colors.textSecondary,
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
              <LinearGradient
                colors={[gradients.brand[0], gradients.brand[1], gradients.brand[2]]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
              >
                {inner}
              </LinearGradient>
            ) : (
              inner
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
