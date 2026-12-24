import { useCallback, useRef, useState } from "react";
import { AppState, Modal, Platform, Text, TextInput, View } from "react-native";
import { useFocusEffect, useNavigation } from "expo-router";
import { createPairingScan, PAIRING_SCAN, type ScanStage } from "../lib/pairingScan";
import { useAppStore, getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { PAIRING_INTAKE, pairingIntake } from "../lib/pairingIntake";
import { reviewPairing, type ReviewState } from "../lib/pairingReview";
import { drawnLines } from "../lib/bidi";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { approvalPhone, useApprovalPhone } from "./ApprovalPhone";
import type { NativePhone } from "../lib/phoneKey";
import { Button } from "./Button";

// Older native builds have no ExpoCamera. Even importing its JS entry
// eagerly would require the native module on an unrelated settings screen.
function loadScanner(): typeof import("expo-camera") | null {
  if (!PAIRING_INTAKE || !PAIRING_SCAN || (Platform.OS !== "android" && Platform.OS !== "ios")) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-camera");
  } catch { return null; }
}
const camera = loadScanner();
const CameraView = camera?.CameraView;

export function PairingReview({ phone }: { phone: NativePhone }) {
  const session = useApprovalPhone();
  const t = useT();
  const { colors } = useTheme();
  const navigation = useNavigation();
  const [view, show] = useState<ReviewState | null>(null);
  const [start, setStart] = useState<(() => void) | null>(null);
  const revision = useRef(0);
  const scanner = useRef<ReturnType<typeof createPairingScan> | null>(null);
  const waiting = useRef<ReviewState | null>(null);
  const [scan, setScan] = useState<{ stage: ScanStage; ticket: ReturnType<typeof createPairingScan> } | null>(null);
  const stopScan = useCallback(() => {
    const previous = scanner.current;
    scanner.current = null;
    previous?.cancel();
    setScan(null);
  }, []);

  useFocusEffect(useCallback(() => {
    if (!PAIRING_INTAKE || !session || session.enrolled() || phone.signal.aborted) return;
    const owner = getAuthSessionSnapshot();
    const { userId, tenantId } = owner;
    if (!owner.token || !userId || !tenantId || owner.generation !== phone.generation) return;
    let leave: (() => void) | undefined;
    const reset = () => {
      revision.current++;
      waiting.current = null;
      stopScan();
      leave?.();
      leave = undefined;
      show(null);
    };
    const ready = () => {
      reset();
      const ticket = revision.current;
      const current = () => ticket === revision.current && navigation.isFocused() &&
        AppState.currentState === "active" && isAuthSessionCurrent(owner) && session.active() && !phone.signal.aborted;
      setStart(() => () => {
        if (!current() || leave) return;
        const port = approvalPhone.pairing(session, phone);
        if (!port) return;
        const { deviceId, keyId, publicKey } = phone;
        leave = reviewPairing(pairingIntake, { deviceId, keyId, publicKey, userId, tenantId }, port, current, state => {
          if (!current()) return;
          stopScan();
          waiting.current = state?.paste ? state : null;
          if (!state) ready();
          else show(state);
        });
      });
    };
    ready();
    const unsubscribe = useAppStore.subscribe(() => {
      if (!isAuthSessionCurrent(owner)) { reset(); setStart(null); }
    });
    let authenticating = false;
    const sub = AppState.addEventListener("change", state => {
      // Face ID may temporarily deactivate the app. A real background
      // transition always cancels, and the signer waits for active state.
      if (Platform.OS === "ios" && state === "inactive" && phone.authenticating()) {
        authenticating = true;
        return;
      }
      if (state === "active" && authenticating) { authenticating = false; return; }
      authenticating = false;
      // Android hands off to a system activity. iOS permission prompts
      // can transiently make the app inactive. Never retain an open preview.
      if (scanner.current && waiting.current) {
        if (state === "active") {
          if (waiting.current.resumeWaiting?.()) scanner.current?.resume();
          return;
        }
        if (Platform.OS === "android" || (state === "inactive" && scanner.current.prompting())) return;
      }
      if (state === "active") ready();
      else { reset(); setStart(null); }
    });
    return () => { unsubscribe(); sub.remove(); reset(); setStart(null); };
  }, [phone, navigation, stopScan, session]));

  function launch(target: ReviewState) {
    if (!camera || !CameraView || !PAIRING_SCAN || !target.paste || waiting.current !== target || scanner.current) return;
    if (!target.resumeWaiting?.()) return;
    const owner = getAuthSessionSnapshot();
    const android = Platform.OS === "android";
    const ticket = createPairingScan({
      android,
      permission: async () => (await camera.Camera.requestCameraPermissionsAsync()).granted === true,
      subscribe: callback => CameraView.onModernBarcodeScanned(callback),
      launch: () => CameraView.launchScanner({ barcodeTypes: ["qr"] }),
    }, () => waiting.current === target && !!owner.token && owner.generation === phone.generation &&
      isAuthSessionCurrent(owner) && navigation.isFocused(),
    () => AppState.currentState === "active", target.paste, stage => {
      if (scanner.current !== ticket) return;
      if (stage === "closed" || stage === "failed") scanner.current = null;
      setScan(stage === "closed" ? null : { stage, ticket });
    });
    scanner.current = ticket;
    void ticket.start();
  }

  if (!start || !session?.active() || session.enrolled() || phone.signal.aborted) return null;
  if (!view) return <Button variant="ghost" onPress={start}>{t("pair.start")}</Button>;
  const message = view.phase === "waiting" ? t("pair.waiting") : view.phase === "checking" ? t("common.loading")
    : view.phase === "error" ? t("common.error") : view.phase === "consent" ? t("pair.consent") : t("pair.compare");
  return (
    <View style={{ gap: 10, marginBottom: 12 }}>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>{message}</Text>
      {view.paste && PAIRING_SCAN && CameraView && (Platform.OS === "ios" ||
        (Platform.OS === "android" && CameraView.isModernBarcodeScannerAvailable)) && (
        <>
          <Button variant="ghost" onPress={() => launch(view)}>{t("pair.scan")}</Button>
          {scan?.stage === "failed" && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{t("pair.scanFailed")}</Text>}
          {scan && scan.stage !== "failed" && (
            <Modal visible onRequestClose={scan.ticket.cancel} presentationStyle="pageSheet">
              <View style={{ backgroundColor: colors.surface, flex: 1, padding: 24, gap: 16 }}>
                {scan.stage === "camera" && Platform.OS === "ios" ? (
                  <CameraView style={{ flex: 1 }} facing="back" mute barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                    onMountError={scan.ticket.fail}
                    onBarcodeScanned={event => { if (event.type === "qr") scan.ticket.frame(event.data); }} />
                ) : <Text style={{ color: colors.textPrimary }}>{t("common.loading")}</Text>}
                <Button variant="ghost" onPress={scan.ticket.cancel}>{t("common.cancel")}</Button>
              </View>
            </Modal>
          )}
        </>
      )}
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
          {drawnLines(view.fingerprint.match(/.{4}/g)?.join(" ") ?? "")}
        </Text>
      )}
      <Button variant="ghost" onPress={view.cancel}>{view.phase === "compare" || view.phase === "checking" ? t("pair.close") : t("common.cancel")}</Button>
      {view.enroll && <Button variant="primary" onPress={view.enroll}>{t("pair.enroll")}</Button>}
      {view.confirm && <Button variant="primary" onPress={view.confirm}>{t("pair.send")}</Button>}
    </View>
  );
}
