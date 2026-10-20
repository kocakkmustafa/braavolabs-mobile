import { useState } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { useTheme } from "../lib/useTheme";
import { validSeries } from "../lib/chartPresentation";

interface SparkLineProps {
  data: number[];
  color?: string;
  height?: number;
  /** Show the area fill below the line for a sparkline-area look. */
  area?: boolean;
}

/**
 * Lightweight inline trend line — feed it a series of numbers, get a
 * smooth path. We use Catmull-Rom-ish bezier smoothing for a nicer
 * curve without pulling in d3-shape.
 *
 * Used for "spend over last N runs" or "successful runs per day".
 */
export function SparkLine({
  data,
  color: customColor,
  height = 40,
  area = true,
}: SparkLineProps) {
  const { colors } = useTheme();
  const color = customColor ?? colors.primaryContainer;
  const [width, setWidth] = useState(0);

  if (!validSeries(data) || width <= 0) {
    return (
      <View
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{ height, width: "100%" }}
      />
    );
  }

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const stepX = width / (data.length - 1);

  const points = data.map((v, i) => ({
    x: i * stepX,
    y: height - ((v - min) / range) * (height - 4) - 2,
  }));

  // Quadratic-curve smoothing: each segment is drawn through the
  // midpoint between two consecutive points so the curve never
  // overshoots its data range.
  let line = `M ${points[0]!.x} ${points[0]!.y}`;
  for (let i = 1; i < points.length; i++) {
    const mid = {
      x: (points[i - 1]!.x + points[i]!.x) / 2,
      y: (points[i - 1]!.y + points[i]!.y) / 2,
    };
    line += ` Q ${points[i - 1]!.x} ${points[i - 1]!.y} ${mid.x} ${mid.y}`;
  }
  line += ` L ${points[points.length - 1]!.x} ${points[points.length - 1]!.y}`;

  const fill = `${line} L ${points[points.length - 1]!.x} ${height} L 0 ${height} Z`;

  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ width: "100%", height }}
    >
      <Svg accessible={false} width={width} height={height}>
        <Defs>
          <LinearGradient id="spark-fill" x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity={0.3} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        {area && <Path d={fill} fill="url(#spark-fill)" />}
        <Path d={line} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
