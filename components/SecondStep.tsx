import { useEffect, useRef, useState, type ComponentRef } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, ScrollView, Text, View, type TextInput } from "react-native";
import { announceCommand } from "../lib/announceCommand";
import { useLocale, useT } from "../lib/i18n";
import { leaveSignIn, submitSecondStep } from "../lib/secondStep";
import { useRevealAboveKeyboard } from "../lib/useRevealAboveKeyboard";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { HelmetLogo } from "./HelmetLogo";
import { Input } from "./Input";
import { MeshBackground } from "./MeshBackground";

/** Arabic, Persian and Hindi keyboards type their own digits. The first digit of each row in Unicode. */
const DIGIT_ROWS = [0x0660, 0x06f0, 0x0966];

export function sixDigits(typed: string): string {
  return [...typed].map(char => {
    const point = char.codePointAt(0)!;
    const zero = DIGIT_ROWS.find(row => point >= row && point <= row + 9);
    return zero === undefined ? char : String(point - zero);
  }).join("").replace(/[^0-9]/g, "").slice(0, 6);
}

export const recoveryCode = (typed: string) => typed.replace(/\s/g, "").slice(0, 64);

/** The question for the code, over the sign-in screens. What is typed lives in this component and nowhere else. */
export function SecondStep({ id }: { id: number }) {
  const t = useT();
  const rtl = useLocale() === "ar";
  const { colors } = useTheme();
  const { scroll, section } = useRevealAboveKeyboard();
  const field = useRef<ComponentRef<typeof TextInput> | null>(null);
  const sending = useRef(false);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => { leaveSignIn(); return true; });
    return () => back.remove();
  }, []);

  function say(message: string) {
    setError(message);
    // TalkBack uses the live region below; VoiceOver needs an explicit announcement.
    if (message && Platform.OS === "ios") announceCommand(message);
  }

  const complete = recovery ? code.length > 0 : code.length === 6;

  async function submit() {
    if (sending.current || !complete) return;
    sending.current = true;
    setBusy(true);
    say("");
    const outcome = await submitSecondStep(id, code);
    if (outcome === "done" || outcome === "gone" || outcome === "closed") return;
    if (outcome === "expired") {
      // The sign-in screen shows the sentence; this screen is already going.
      announceCommand(t("secondStep.expired"));
      return;
    }
    sending.current = false;
    setBusy(false);
    if (outcome === "wrong") {
      setCode("");
      say(t(recovery ? "secondStep.wrongRecovery" : "secondStep.wrong"));
      field.current?.focus();
    } else if (outcome === "tooMany") {
      if (!recovery) setCode("");
      say(t(recovery ? "secondStep.tooManyRecovery" : "secondStep.tooMany"));
    } else if (outcome === "wait") {
      say(t("secondStep.tooManyRecovery"));
    } else {
      say(t(outcome === "offline" ? "common.networkError" : "common.serverError"));
    }
  }

  function change(typed: string) {
    if (sending.current) return;
    setCode(recovery ? recoveryCode(typed) : sixDigits(typed));
  }

  function switchKind() {
    if (sending.current) return;
    setRecovery(!recovery);
    setCode("");
    say("");
  }

  const text = { textAlign: "center", writingDirection: rtl ? "rtl" : "ltr" } as const;
  const label = t(recovery ? "secondStep.recoveryCode" : "secondStep.code");
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={leaveSignIn} style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          {...scroll}
          contentContainerStyle={{ flexGrow: 1, justifyContent: "center", paddingHorizontal: 24, paddingVertical: 48, zIndex: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ alignItems: "center", marginBottom: 28 }}>
            <View style={{ marginBottom: 22 }}><HelmetLogo size={72} glow={false} /></View>
            <Text accessibilityRole="header" style={{ fontSize: 26, lineHeight: 32, fontFamily: "SpaceGrotesk_700Bold", fontWeight: "600", color: colors.textPrimary, ...text }}>
              {t("secondStep.title")}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 21, marginTop: 8, fontFamily: "Inter_400Regular", ...text }}>
              {t(recovery ? "secondStep.recoveryBody" : "secondStep.body")}
            </Text>
          </View>
          <View {...section} style={{ gap: 12 }}>
            <Input
              key={recovery ? "recovery" : "code"}
              ref={field}
              icon="lock"
              autoFocus
              accessibilityLabel={label}
              placeholder={label}
              value={code}
              onChangeText={change}
              onSubmitEditing={submit}
              submitBehavior="submit"
              returnKeyType="done"
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              {...(recovery
                ? { keyboardType: Platform.OS === "ios" ? "ascii-capable" : "default", autoComplete: "off", textContentType: "none" } as const
                : { keyboardType: "number-pad", autoComplete: "one-time-code", textContentType: "oneTimeCode" } as const)}
              // A code reads from left to right in every language.
              style={{ writingDirection: "ltr", textAlign: rtl ? "right" : "left" }}
            />
            <Text
              accessible={!!error}
              accessibilityLiveRegion="polite"
              style={{ color: colors.errorTone, fontSize: 13, lineHeight: 19, fontFamily: "Inter_400Regular", writingDirection: text.writingDirection, textAlign: rtl ? "right" : "left", ...(error ? {} : { height: 0 }) }}
            >
              {error}
            </Text>
            <Button fullWidth onPress={submit} loading={busy} disabled={!complete} accessibilityLabel={t("auth.signIn")}>
              {t("auth.signIn")}
            </Button>
            <Button fullWidth variant="ghost" onPress={switchKind} disabled={busy}>
              {t(recovery ? "secondStep.useCode" : "secondStep.useRecovery")}
            </Button>
            <Button fullWidth variant="ghost" onPress={leaveSignIn}>{t("closedAccount.back")}</Button>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
