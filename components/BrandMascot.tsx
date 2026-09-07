import { Image, View } from "react-native";
import type { BrandMotionState } from "../lib/brandMotion";
import { useBrandMotion } from "../lib/useBrandMotion";
import { ThinkingCoin } from "./ThinkingCoin";

/** Approved opaque atlas, cropped one square cell at a time, beside real text. */
export function BrandMascot({ state, size = 80 }: { state: BrandMotionState; size?: number }) {
  const { frame, animate } = useBrandMotion(state);
  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 0 }}
    >
      <View style={{ width: size, height: size, overflow: "hidden", borderRadius: 12, backgroundColor: "#171816" }}>
        <Image
          source={require("../assets/brand/mascot-gestures-expressive-v1.png")}
          accessible={false}
          fadeDuration={0}
          resizeMode="stretch"
          style={{ position: "absolute", width: size * 4, height: size * 3, left: -(frame % 4) * size, top: -Math.floor(frame / 4) * size }}
        />
      </View>
      {state === "thinking" ? <ThinkingCoin animate={animate} /> : null}
    </View>
  );
}
