import { createContext, useContext, useLayoutEffect, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { getAuthSessionSnapshot } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { remaining, verifyPreview, type Card, type ReviewSource } from "../lib/artifactPreview";

// No provider until the server can supply an authenticated current review.
export const ArtifactSource = createContext<ReviewSource | null>(null);
type Verified = NonNullable<Awaited<ReturnType<typeof verifyPreview>>>;

export function ArtifactPreview({ card }: { card: Card }) {
  const source = useContext(ArtifactSource);
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const [result, setResult] = useState<{ source: ReviewSource; preview: Verified } | null>(null);
  useLayoutEffect(() => {
    setResult(null);
    if (!source || !navigation.isFocused() || AppState.currentState !== "active") return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      active = false;
      clearTimeout(timer);
      setResult(null);
    };
    const off = navigation.addListener("blur", clear);
    const background = AppState.addEventListener("change", state => { if (state !== "active") clear(); });
    source.signal.addEventListener("abort", clear);
    void verifyPreview(source, card, getAuthSessionSnapshot).then(preview => {
      if (!preview || !active || !navigation.isFocused()) return;
      const ms = remaining(source, card, getAuthSessionSnapshot());
      if (!ms) return;
      timer = setTimeout(clear, ms);
      setResult({ source, preview });
    });
    return () => {
      active = false;
      clearTimeout(timer);
      source.signal.removeEventListener("abort", clear);
      background.remove();
      off();
    };
  }, [source, navigation, card]);

  const preview = source && result?.source === source && remaining(source, card, getAuthSessionSnapshot())
    ? result.preview : null;
  if (!preview) return <Text style={{ color: colors.textSecondary }}>{t("drafts.previewUnavailable")}</Text>;
  return (
    <View style={{ gap: 8, marginTop: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontWeight: "600" }}>
        {preview.kind} · {t("approvals.previewOnly")}
      </Text>
      <Text style={{ color: colors.textSecondary, writingDirection: "ltr" }}>{preview.revision}</Text>
      <Text style={{ color: colors.textSecondary, writingDirection: "ltr" }}>SHA-256 {preview.digest}</Text>
      <Text style={{ color: colors.textPrimary, fontSize: 16, lineHeight: 24 }}>{preview.text}</Text>
    </View>
  );
}
