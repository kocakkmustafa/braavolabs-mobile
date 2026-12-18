import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { devicePost, trustedDevices, TRUSTED_DEVICES, type DeviceView } from "../lib/trustedDevices";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { PairingReview, type ProvisionedPhone } from "./PairingReview";
import { PHONE_APPROVAL_SESSIONS } from "../lib/approvalPhone";
import { APPROVAL_PUSH_DETAIL } from "../lib/approvalTarget";
import { ApprovalPhonePanel } from "./ApprovalPhonePanel";
import { Button } from "./Button";

export function TrustedDevices({ generation, phone }: { generation: number; phone?: ProvisionedPhone }) {
  if (!TRUSTED_DEVICES || process.env.EXPO_PUBLIC_MOCK === "1") return null;
  return (
    <>
      {PHONE_APPROVAL_SESSIONS && APPROVAL_PUSH_DETAIL &&
        <ApprovalPhonePanel key={`approval-phone-${generation}`} generation={generation} />}
      {PHONE_APPROVAL_SESSIONS && APPROVAL_PUSH_DETAIL && phone?.generation === generation && <PairingReview key={generation} phone={phone} />}
      <Panel key={`devices-${generation}`} generation={generation} />
    </>
  );
}

function Panel({ generation }: { generation: number }) {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const t = useT();
  const [view, show] = useState<DeviceView | null>(null);
  useFocusEffect(useCallback(() => {
    const owner = getAuthSessionSnapshot();
    if (!owner.token || !owner.userId || !owner.tenantId || owner.generation !== generation) return;
    const current = () => navigation.isFocused() && isAuthSessionCurrent(owner);
    const leave = trustedDevices(devicePost(() => getAuthSessionSnapshot().token), current, show);
    return () => { leave(); show(null); };
  }, [generation, navigation]));

  if (!view) return null;
  const { phase, selected, rows } = view;
  const message = phase === "unknown" ? t("devices.unknown") : phase === "removed" ? t("devices.removed")
    : phase === "error" ? t("common.error") : phase === "loading" ? t("common.loading")
      : rows?.length === 0 ? t("devices.empty") : null;
  const label = (device: { deviceId: string; keyId: string }) =>
    t("devices.identity", { device: `\u2066${device.deviceId}\u2069`, key: `\u2066${device.keyId}\u2069` });
  return (
    <View style={{ marginBottom: 18, gap: 10 }}>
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
