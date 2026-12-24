import { useCallback, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "expo-router";
import { useAppStore, getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { manageDevices, TRUSTED_DEVICES, type DeviceView } from "../lib/trustedDevices";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { PhoneRegistration } from "./PhoneRegistration";
import { PHONE_APPROVAL_SESSIONS } from "../lib/approvalPhone";
import { APPROVAL_PUSH_DETAIL } from "../lib/approvalTarget";
import { draftReviewEnabled } from "../lib/draftReview";
import { PhoneProofStep } from "./PhoneProofStep";
import { ApprovalPhonePanel } from "./ApprovalPhonePanel";
import { DraftReviewPanel } from "./DraftReviewPanel";
import { Input } from "./Input";
import { Button } from "./Button";

export function TrustedDevices({ generation }: { generation: number }) {
  if (!TRUSTED_DEVICES || process.env.EXPO_PUBLIC_MOCK === "1") return null;
  return (
    <>
      {PHONE_APPROVAL_SESSIONS && APPROVAL_PUSH_DETAIL &&
        <ApprovalPhonePanel key={`approval-phone-${generation}`} generation={generation} />}
      {PHONE_APPROVAL_SESSIONS && APPROVAL_PUSH_DETAIL && <PhoneRegistration key={generation} generation={generation} />}
      {PHONE_APPROVAL_SESSIONS && APPROVAL_PUSH_DETAIL && draftReviewEnabled() &&
        <DraftReviewPanel key={`drafts-${generation}`} generation={generation} />}
      {PHONE_APPROVAL_SESSIONS && APPROVAL_PUSH_DETAIL && <PhoneProofStep key={`phone-proof-${generation}`} quiet />}
      <Panel key={`devices-${generation}`} generation={generation} />
    </>
  );
}

function Panel({ generation }: { generation: number }) {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const t = useT();
  const token = useAppStore(s => s.token);
  const [view, show] = useState<DeviceView | null>(null);
  useFocusEffect(useCallback(() => {
    const owner = getAuthSessionSnapshot();
    if (!owner.token || token !== owner.token || !owner.userId || !owner.tenantId || owner.generation !== generation) return;
    const current = () => navigation.isFocused() && AppState.currentState === "active" &&
      isAuthSessionCurrent(owner) && getAuthSessionSnapshot().token === owner.token;
    let leave = () => {};
    const reset = () => { leave(); show(null); };
    const start = () => {
      reset();
      if (current()) leave = manageDevices(owner, current, show);
    };
    start();
    const unsubscribe = useAppStore.subscribe(() => { if (!current()) reset(); });
    const sub = AppState.addEventListener("change", state => { if (state === "active") start(); else reset(); });
    return () => { unsubscribe(); sub.remove(); reset(); };
  }, [generation, navigation, token]));

  if (!view) return null;
  const { phase, selected, rows } = view;
  const message = phase === "unknown" ? t("devices.unknown") : phase === "removed" ? t("devices.removed")
    : phase === "error" ? t("common.error") : phase === "loading" ? t("common.loading")
      : rows?.length === 0 ? t("devices.empty") : null;
  const label = (device: { deviceId: string; keyId: string }) =>
    t("devices.identity", { device: `\u2066${device.deviceId}\u2069`, key: `\u2066${device.keyId}\u2069` });
  return (
    <View style={{ marginBottom: 18, gap: 10 }}>
      {view.authorize && <OwnerForm authorize={view.authorize} />}
      {view.close && <Button variant="ghost" onPress={view.close}>{t("pair.close")}</Button>}
      {view.reload && <Button variant="ghost" onPress={view.reload}>{t("devices.list")}</Button>}
      {message && <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>{message}</Text>}
      {rows?.map(({ device, select }) => (
        <View key={device.deviceId} style={{ gap: 6 }}>
          <Text style={{ color: colors.textPrimary }}>{label(device)}</Text>
          <Button variant="ghost" accessibilityLabel={t("devices.remove") + " · " + label(device)} onPress={select}>{t("devices.remove")}</Button>
        </View>
      ))}
      {selected && (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>
            {t("devices.confirm") + "\n" + label(selected)}
          </Text>
          <Button variant="ghost" onPress={view.cancel}>{t("common.cancel")}</Button>
          <Button variant="primary" onPress={view.confirm}>{t("devices.remove")}</Button>
        </>
      )}
    </View>
  );
}

function OwnerForm({ authorize }: { authorize: NonNullable<DeviceView["authorize"]> }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!open) return <Button variant="ghost" onPress={() => setOpen(true)}>{t("devices.list")}</Button>;
  return <OwnerPassword authorize={authorize} cancel={() => setOpen(false)} />;
}

function OwnerPassword({ authorize, cancel }: { authorize: NonNullable<DeviceView["authorize"]>; cancel: () => void }) {
  const t = useT();
  const password = useRef("");
  const live = useRef(false);
  useFocusEffect(useCallback(() => {
    live.current = true;
    return () => { live.current = false; password.current = ""; };
  }, []));
  return <>
    <Input secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off"
      accessibilityLabel={t("login.passwordPlaceholder")} placeholder={t("login.passwordPlaceholder")}
      onChangeText={value => { if (live.current) password.current = value; }} />
    <Button variant="primary" onPress={() => {
      if (!live.current || !password.current) return;
      void authorize(password.current);
      password.current = "";
    }}>{t("devices.list")}</Button>
    <Button variant="ghost" onPress={() => { live.current = false; password.current = ""; cancel(); }}>{t("common.cancel")}</Button>
  </>;
}
