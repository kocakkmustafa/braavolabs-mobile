import { useCallback, useRef, useState } from "react";
import { AppState, Text, TextInput, View } from "react-native";
import { useFocusEffect, useNavigation } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { PAIRING_INTAKE, pairingIntake } from "../lib/pairingIntake";
import { reviewPairing, type Phone, type Delegation, type ReviewState } from "../lib/pairingReview";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { Button } from "./Button";

// Supplied only by the future authenticated key provider, never route params.
export type ProvisionedPhone = Phone & { generation: number; delegation: Delegation };

export function PairingReview({ phone }: { phone: ProvisionedPhone }) {
  const t = useT();
  const { colors } = useTheme();
  const navigation = useNavigation();
  const [view, show] = useState<ReviewState | null>(null);
  const [start, setStart] = useState<(() => void) | null>(null);
  const revision = useRef(0);

  useFocusEffect(useCallback(() => {
    if (!PAIRING_INTAKE) return;
    const owner = getAuthSessionSnapshot();
    const { userId, tenantId } = owner;
    if (!owner.token || !userId || !tenantId || owner.generation !== phone.generation) return;
    let leave: (() => void) | undefined;
    const reset = () => {
      revision.current++;
      leave?.();
      leave = undefined;
      show(null);
    };
    const ready = () => {
      reset();
      const ticket = revision.current;
      const current = () => ticket === revision.current && navigation.isFocused() &&
        AppState.currentState === "active" && isAuthSessionCurrent(owner);
      setStart(() => () => {
        if (!current() || leave) return;
        leave = reviewPairing(pairingIntake, { ...phone, userId, tenantId }, phone.delegation, current, state => {
          if (!current()) return;
          if (!state) ready();
          else show(state);
        });
      });
    };
    ready();
    const sub = AppState.addEventListener("change", state => {
      if (state === "active") ready();
      else { reset(); setStart(null); }
    });
    return () => { sub.remove(); reset(); setStart(null); };
  }, [phone, navigation]));

  if (!start) return null;
  if (!view) return <Button variant="ghost" onPress={start}>{t("pair.start")}</Button>;
  const message = view.phase === "waiting" ? t("pair.waiting") : view.phase === "checking" ? t("common.loading")
    : view.phase === "error" ? t("common.error") : view.phase === "consent" ? t("pair.consent") : t("pair.compare");
  return (
    <View style={{ gap: 10, marginBottom: 12 }}>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>{message}</Text>
      {view.paste && (
        <TextInput
          accessibilityLabel={message}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="none"
          maxLength={100}
          onChangeText={view.paste}
          style={{ color: colors.textPrimary, borderWidth: 1, borderColor: colors.outlineVariant, padding: 12 }}
        />
      )}
      {view.fingerprint && (
        <Text style={{ color: colors.textPrimary, writingDirection: "ltr", textAlign: "left" }}>
          {view.fingerprint.match(/.{4}/g)?.join(" ")}
        </Text>
      )}
      <Button variant="ghost" onPress={view.cancel}>{view.phase === "compare" || view.phase === "checking" ? t("pair.close") : t("common.cancel")}</Button>
      {view.confirm && <Button variant="primary" onPress={view.confirm}>{t("pair.send")}</Button>}
    </View>
  );
}
