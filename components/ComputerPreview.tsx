import { createContext, useContext, useLayoutEffect, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { Svg, Rect, Circle } from "react-native-svg";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { openComputerPreview, type SyntheticReview } from "../lib/computerPreview";
import type { Approval } from "../lib/inboxModel";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

// No production provider. A JSON response cannot grant access.
export const ComputerReview = createContext<SyntheticReview | null>(null);
type Preview = NonNullable<ReturnType<typeof openComputerPreview>>;
export function ComputerPreview({ card }: { card: Approval }) {
  const source = useContext(ComputerReview);
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const [state, set] = useState<{
    source: SyntheticReview;
    card: Approval;
    preview: Preview;
  } | null>(null);
  useLayoutEffect(() => {
    set(null);
    if (!source || !navigation.isFocused() || AppState.currentState !== "active") return;
    const preview = openComputerPreview(source, card, getAuthSessionSnapshot);
    if (!preview) return;
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false;
    const clear = () => {
      dispose();
      set(null);
    };
    const off = navigation.addListener("blur", clear);
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") clear();
    });
    const unsubscribe = useAppStore.subscribe(() => {
      if (!preview.remaining()) clear();
    });
    const signals = [source.signal, source.phone.signal];
    signals.forEach((s) => s.addEventListener("abort", clear));
    const ms = preview.remaining();
    if (!ms) clear();
    else {
      timer = setTimeout(clear, ms);
      set({ source, card, preview });
    }
    return dispose;
    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      off();
      sub.remove();
      signals.forEach((s) => s.removeEventListener("abort", clear));
    }
  }, [source, card, navigation]);
  const p =
    state &&
    state.source === source &&
    state.card === card &&
    state.preview.remaining() &&
    navigation.isFocused() &&
    AppState.currentState === "active"
      ? state.preview
      : null;
  if (!p)
    return <Text style={{ color: colors.textSecondary }}>{t("drafts.previewUnavailable")}</Text>;
  return (
    <View pointerEvents="none">
      <Text style={{ color: colors.textPrimary }}>
        {t("approvals.previewOnly")} · {p.bundle} #{p.window} · ({p.x}, {p.y})
      </Text>
      <Svg width={240} height={150} viewBox="0 0 16 10">
        <Rect width={16} height={10} fill="#e0e0e0" />
        <Rect width={16} height={2} fill="#202020" />
        <Rect x={9} y={6} width={6} height={3} fill="#505050" />
        <Circle
          cx={p.x + 0.5}
          cy={p.y + 0.5}
          r={0.42}
          stroke="#ff4040"
          strokeWidth={0.16}
          fill="none"
        />
      </Svg>
    </View>
  );
}
