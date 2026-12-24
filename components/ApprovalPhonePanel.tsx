import { useCallback, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "expo-router";
import { getAuthSessionSnapshot } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { approvalPhone, useApprovalPhone } from "./ApprovalPhone";
import { Input } from "./Input";
import { Button } from "./Button";

// Explicit sign-in before pairing only. A notification never prompts for a password.
// `verifyLabel`: used where the password is not about notifications and no pairing follows.
export function ApprovalPhonePanel({ generation, verifyLabel }: { generation: number; verifyLabel?: string }) {
  const session = useApprovalPhone();
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const password = useRef("");
  const pending = useRef<AbortController | null>(null);
  const [stage, setStage] = useState<"idle" | "input" | "busy" | "error">("idle");
  const cancel = useCallback(() => {
    password.current = "";
    pending.current?.abort();
    pending.current = null;
    setStage("idle");
  }, []);
  useFocusEffect(useCallback(() => {
    const listener = AppState.addEventListener("change", state => { if (state !== "active") cancel(); });
    return () => { listener.remove(); cancel(); };
  }, [cancel]));

  async function submit() {
    if (pending.current || stage !== "input" || !navigation.isFocused() ||
        AppState.currentState !== "active" || getAuthSessionSnapshot().generation !== generation) return;
    if (!password.current) return;
    const request = pending.current = new AbortController();
    const result = approvalPhone.start(password.current, request.signal);
    password.current = "";
    setStage("busy");
    const ok = await result;
    if (pending.current === request) {
      pending.current = null;
      setStage(ok ? "idle" : "error");
    }
  }
  if (session) return (
    <View style={{ gap: 10 }}>
      {!verifyLabel && <Text style={{ color: colors.textPrimary }}>{session.enrolled() ? t("pair.enrolled") : t("pair.phoneActive")}</Text>}
      <Button variant="ghost" onPress={() => { if (approvalPhone.read() === session) approvalPhone.end(); }}>
        {t("pair.close")}
      </Button>
    </View>
  );
  const input = stage === "input";
  return (
    <View style={{ gap: 10 }}>
      {(stage === "error" || (stage === "idle" && approvalPhone.pairingFailed(generation))) && <Text role="alert" style={{ color: colors.textPrimary }}>{t("common.error")}</Text>}
      {input && <Input secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off"
        accessibilityLabel={t("login.passwordPlaceholder")} placeholder={t("login.passwordPlaceholder")}
        onChangeText={text => { password.current = text; }} />}
      <Button variant="ghost" loading={stage === "busy"} onPress={input ? submit : () => setStage("input")}>
        {verifyLabel ?? t("pair.phoneVerify")}
      </Button>
      {(input || stage === "busy") && <Button variant="ghost" onPress={cancel}>{t("common.cancel")}</Button>}
    </View>
  );
}
