import { Text, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "../lib/useTheme";
import { compactNumber } from "../lib/format";
import { barPercentages } from "../lib/chartPresentation";

interface Datum {
  label: string;
  value: number;
  /** Optional per-bar accent. Defaults to brand cyan. */
  color?: string;
}

interface BarChartProps {
  data: Datum[];
  /** Chart width — defaults to fill parent via flexBasis. */
  width?: number;
  /** Per-bar height. */
  barHeight?: number;
  /** Show numeric value next to each bar. */
  showValues?: boolean;
}

/**
 * Horizontal bar chart with gradient-filled bars. Each bar is a single
 * SVG rect; the parent View provides labels so we can use real text
 * styling (font, RTL, accessibility) instead of SVG <Text>.
 */
export function BarChart({
  data,
  width,
  barHeight = 8,
  showValues = true,
}: BarChartProps) {
  const { colors } = useTheme();
  const percentages = barPercentages(data.map(d => d.value));

  return (
    <View style={{ gap: 14, ...(width === undefined ? {} : { width }) }}>
      {data.map((d, idx) => {
        const pct = percentages[idx];
        const accent = d.color ?? colors.primaryContainer;
        return (
          <View key={`${d.label}-${idx}`} accessible accessibilityLabel={`${d.label}: ${compactNumber(d.value)}`}>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                marginBottom: 6,
              }}
            >
              <Text
                style={{
                  color: colors.onSurfaceVariant,
                  fontSize: 12,
                  fontFamily: "Inter_500Medium",
                  flex: 1,
                  marginEnd: 8,
                }}
              >
                {d.label}
              </Text>
              {showValues && (
                <Text
                  style={{
                    color: colors.faint,
                    fontSize: 11,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {compactNumber(d.value)}
                </Text>
              )}
            </View>
            <View
              style={{
                height: barHeight,
                borderRadius: barHeight / 2,
                backgroundColor: colors.selected,
                overflow: "hidden",
              }}
            >
              <Svg accessible={false} width="100%" height={barHeight}>
                <Defs>
                  <LinearGradient id={`bar-${idx}`} x1="0" x2="1" y1="0" y2="0">
                    <Stop offset="0" stopColor={accent} stopOpacity={0.9} />
                    <Stop offset="1" stopColor={accent} stopOpacity={0.55} />
                  </LinearGradient>
                </Defs>
                <Rect
                  x={0}
                  y={0}
                  width={`${pct}%`}
                  height={barHeight}
                  rx={barHeight / 2}
                  ry={barHeight / 2}
                  fill={`url(#bar-${idx})`}
                />
              </Svg>
            </View>
          </View>
        );
      })}
    </View>
  );
}
