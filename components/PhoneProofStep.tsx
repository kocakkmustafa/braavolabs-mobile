import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useLocale } from "../lib/i18n";
import { phoneProofEnabled } from "../lib/callerStatement";
import { phoneProofStep, phoneProofText } from "../lib/phoneProofCopy";
import { LoginWithoutId } from "../lib/phoneInstallation";
import { StopNotAsked } from "../lib/stopSigner";
import { useTheme } from "../lib/useTheme";
import { useApprovalPhone } from "./ApprovalPhone";
import { Button } from "./Button";
import { phoneInstallation, useOwnInstallation } from "./PhoneInstallation";

/**
 * EK1-06: the step the person starts while the pairing with the computer is live: one fingerprint, then this phone proves
 * itself for messages and runs. `quiet`: draws nothing until the step can be taken. Null while the switch is off.
 */
export function PhoneProofStep({ quiet, onChange }: { quiet?: boolean; onChange?: () => void }) {
  const locale = useLocale();
  const { colors } = useTheme();
  const own = useOwnInstallation();
  const session = useApprovalPhone();
  const [note, setNote] = useState<"notAsked" | "failed" | "signInAgain" | null>(null);
  const [busy, setBusy] = useState(false);
  const visit = useRef<AbortController | null>(null);
  useEffect(() => () => visit.current?.abort(), []);
  const ready = session?.enrolled() ?? false;
  if (!phoneInstallation || (quiet && !own && !ready && !note)) return null;
  const say = (key: Parameters<typeof phoneProofText>[0]) => phoneProofText(key, {}, locale);
  // With sealed sessions alone the key signs no message and no run, so nothing here says so.
  const asking = phoneProofStep();
  const [about, connected] = phoneProofEnabled() ? ["askNote", "on"] as const : ["sealedNote", "sealedOn"] as const;

  async function start() {
    if (!session || !phoneInstallation || visit.current) return;
    const attempt = visit.current = new AbortController();
    setBusy(true);
    setNote(null);
    let result: typeof note = null;
    try { await phoneInstallation.enroll(session, say(asking), attempt.signal); }
    catch (e) { result = e instanceof StopNotAsked ? "notAsked" : e instanceof LoginWithoutId ? "signInAgain" : "failed"; }
    visit.current = null;
    if (attempt.signal.aborted) return;
    setBusy(false);
    setNote(result);
    if (!result) onChange?.();
  }

  const body = { color: colors.textSecondary, fontFamily: "Inter_400Regular", fontSize: 13, lineHeight: 19 } as const;
  return (
    <View style={{ gap: 10, marginBottom: 12 }}>
      {note && <Text accessibilityRole="alert" style={{ ...body, color: colors.textPrimary }}>{say(note)}</Text>}
      <Text accessibilityLiveRegion="polite" style={body}>{say(own ? connected : ready ? about : "how")}</Text>
      {!own && ready && <Button loading={busy} onPress={() => void start()}>{say(asking)}</Button>}
    </View>
  );
}
