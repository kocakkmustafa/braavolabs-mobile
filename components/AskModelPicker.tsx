import { useReducedMotion } from "../lib/useReducedMotion";
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { askPairKey, isAskSelectionAvailable, type AskModelOption, type AskOptionsStatus, type AskSelection } from "../lib/askSelection";
import { Button } from "./Button";

interface Props {
  selection: AskSelection | null;
  options: AskModelOption[];
  status: AskOptionsStatus;
  /** Why the choices went away while the sheet was open: the company they belonged to was let go. */
  lost?: string | null;
  busy: boolean;
  onLoad: () => void;
  onCancelLoad: () => void;
  onApply: (selection: AskSelection | null) => boolean;
}

/** Draft choices stay inside the sheet until Apply; Cancel never changes mode. */
export function AskModelPicker({ selection, options, status, lost = null, busy, onLoad, onCancelLoad, onApply }: Props) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AskSelection | null>(null);
  // The company took its choices with it: a draft from its list is no longer one.
  useEffect(() => { if (lost) setDraft(null); }, [lost]);
  const currentLabel = selection ? `${selection.provider} · ${selection.model}${selection.reasoningEffort ? ` · ${t(`chat.modelEffort.${selection.reasoningEffort}`)}` : ""}` : t("chat.modelAutomatic");
  const stale = Boolean(selection && status === "ready" && !isAskSelectionAvailable(selection, options));
  const note = status === "unsupported" ? t("chat.modelUnsupported")
    : status === "error" ? t("chat.modelLoadFailed") : stale ? t("chat.modelStale") : null;
  const draftOption = draft ? options.find(option => askPairKey(option) === askPairKey(draft)) : undefined;
  const canApply = draft === null || status === "ready" && isAskSelectionAvailable(draft, options);
  const cancel = () => { setOpen(false); onCancelLoad(); };
  const apply = () => { if (canApply && onApply(draft)) cancel(); };
  const rowStyle = { minHeight: 48, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12, marginBottom: 8 };

  return (
    <View style={{ paddingHorizontal: 18, paddingBottom: 10, gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t("chat.modelLabel")}: ${currentLabel}`}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => { setDraft(selection ? { ...selection } : null); setOpen(true); onLoad(); }}
        style={{ minHeight: 44, justifyContent: "center", opacity: busy ? 0.5 : 1 }}
      >
        <Text style={{ color: colors.textMuted, fontFamily: "Inter_400Regular", fontSize: 12 }}>{t("chat.modelLabel")}</Text>
        <Text numberOfLines={2} style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{currentLabel}</Text>
      </Pressable>
      {note ? <Text accessibilityRole="alert" style={{ color: colors.warning, fontSize: 12, lineHeight: 18 }}>{note}</Text> : null}

      <Modal visible={open} transparent animationType={reduced ? "none" : "slide"} onRequestClose={cancel}>
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 20, backgroundColor: colors.overlay }}>
          <View accessibilityViewIsModal style={{ width: "100%", maxWidth: 520, maxHeight: "85%", borderRadius: 20, padding: 18, backgroundColor: colors.surface }}>
            <Text accessibilityRole="header" style={{ fontSize: 18, fontFamily: "Inter_600SemiBold", color: colors.textPrimary, marginBottom: 14 }}>{t("chat.modelChoose")}</Text>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 10 }}>
              <Pressable accessibilityRole="radio" accessibilityLabel={t("chat.modelAutomatic")} accessibilityState={{ checked: draft === null }} onPress={() => setDraft(null)} style={rowStyle}>
                <Text style={{ color: draft === null ? colors.primary : colors.textPrimary, fontSize: 14 }}>{t("chat.modelAutomatic")}</Text>
              </Pressable>
              {status === "loading" ? (
                <View style={{ gap: 8, paddingVertical: 14 }}>
                  <ActivityIndicator accessibilityLabel={t("chat.modelLoading")} color={colors.primary} />
                  <Text style={{ color: colors.textMuted }}>{t("chat.modelLoading")}</Text>
                </View>
              ) : status === "ready" ? options.length === 0 ? (
                <Text style={{ color: colors.textMuted, lineHeight: 20, paddingVertical: 12 }}>{t("chat.modelEmpty")}</Text>
              ) : options.map(option => {
                const checked = Boolean(draft && askPairKey(draft) === askPairKey(option));
                const label = `${option.provider} · ${option.model}`;
                const why = option.refusal ? t(`agentModel.refusal.${option.refusal}`) : null;
                return (
                  <Pressable key={askPairKey(option)} accessibilityRole="radio" accessibilityLabel={why ? `${label}. ${why}` : label} accessibilityState={why ? { checked, disabled: true } : { checked }} disabled={!!why} onPress={() => setDraft(current => current && askPairKey(current) === askPairKey(option) ? current : { provider: option.provider, model: option.model })} style={rowStyle}>
                    <Text style={{ color: checked ? colors.primary : why ? colors.textMuted : colors.textPrimary, fontSize: 14 }}>{label}</Text>
                    {why ? <Text style={{ color: colors.warning, fontSize: 12, lineHeight: 18 }}>{why}</Text> : null}
                  </Pressable>
                );
              }) : null}
              {note ? <Text accessibilityRole="alert" style={{ color: colors.warning, lineHeight: 20, paddingVertical: 10 }}>{note}</Text> : null}
              {open && lost && status !== "ready" ? <Text accessibilityRole="alert" style={{ color: colors.warning, lineHeight: 20, paddingVertical: 10 }}>{lost}</Text> : null}
              {(status === "error" || status === "unsupported" || stale || lost && status === "idle") ? <Button variant="ghost" onPress={onLoad}>{t("common.retry")}</Button> : null}
              {status === "ready" && draft && draftOption ? (
                <View style={{ paddingTop: 10 }}>
                  <Text style={{ color: colors.textMuted, marginBottom: 8 }}>{t("chat.modelEffort")}</Text>
                  {[undefined, ...draftOption.reasoningEfforts].map(level => {
                    const label = level ? t(`chat.modelEffort.${level}`) : t("chat.modelEffortDefault");
                    return (
                      <Pressable key={level ?? "default"} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: draft.reasoningEffort === level }} onPress={() => setDraft({ provider: draft.provider, model: draft.model, ...(level ? { reasoningEffort: level } : {}) })} style={rowStyle}>
                        <Text style={{ color: draft.reasoningEffort === level ? colors.primary : colors.textPrimary }}>{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </ScrollView>
            <View style={{ gap: 8, paddingTop: 10 }}>
              <Button fullWidth disabled={!canApply || busy} onPress={apply}>{t("chat.modelApply")}</Button>
              <Button fullWidth variant="ghost" onPress={cancel}>{t("common.cancel")}</Button>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
