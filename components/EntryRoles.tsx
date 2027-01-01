import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { announceCommand } from "../lib/announceCommand";
import { spokenText } from "../lib/exactText";
import { useT } from "../lib/i18n";
import { inWireOrder, roleSetting, sameRoles, undecided, type RoleOutcome, type RolePort, type Roles, type RoleView } from "../lib/memoryRoles";
import { member, type SavedSource } from "../lib/savedMemory";
import { getAuthSessionSnapshot } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { around, between, ExactLine, own, type LinePart } from "./ExactText";
import { Icon } from "./Icon";

const SAID = { done: "memory.rolesSaved", changed: "memory.rolesChanged", failed: "memoryAsk.failed" } as const satisfies Record<RoleOutcome, string>;

function Pick({ role, checked, label, parts, onPress }: {
  role: "radio" | "checkbox"; checked: boolean; label: string; parts: readonly LinePart[]; onPress: () => void;
}) {
  const { colors } = useTheme();
  const icon = role === "radio" ? checked ? "radio_button_checked" : "radio_button_unchecked" : checked ? "check_box" : "check_box_outline_blank";
  return (
    <Pressable cssInterop={false} accessibilityRole={role} accessibilityState={{ checked }} accessibilityLabel={label} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 6, paddingStart: role === "checkbox" ? 24 : 0 }}>
      <Icon name={icon} size={22} color={checked ? colors.text2 : colors.textMuted} />
      <View style={{ flex: 1 }}><ExactLine parts={parts} style={{ fontSize: 16, lineHeight: 24 }} /></View>
    </Pressable>
  );
}

function Choice({ view }: { view: Extract<RoleView, { state: "choosing" }> }) {
  const { colors } = useTheme();
  const t = useT();
  const [every, setEvery] = useState(view.roles === null);
  const [picked, setPicked] = useState<readonly string[]>(view.roles ?? []);
  const wanted: Roles = every ? null : picked;
  const turn = (role: string) => setPicked(now => now.includes(role) ? now.filter(one => one !== role) : [...now, role]);
  return (
    <View>
      <View accessibilityRole="radiogroup" accessibilityLabel={t("memory.rolesTitle")}>
        {([["memory.rolesAll", true], ["memory.rolesOnly", false]] as const).map(([key, all]) => (
          <Pick key={key} role="radio" checked={every === all} label={t(key)} parts={[own(t(key))]} onPress={() => setEvery(all)} />
        ))}
      </View>
      {!every && view.choices.map(({ role, gone }) => {
        const note = gone ? ` (${t("memory.rolesGone")})` : "";
        return <Pick key={role} role="checkbox" checked={picked.includes(role)} label={spokenText(role, t, { line: true }) + note}
          parts={note ? [role, own(note)] : [role]} onPress={() => turn(role)} />;
      })}
      {!every && picked.length === 0 && <Text style={{ color: colors.textSecondary }}>{t("memory.rolesNone")}</Text>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        <Button disabled={sameRoles(inWireOrder(wanted), view.roles)} onPress={() => view.save(wanted)}>{t("memory.rolesSave")}</Button>
        <Button variant="ghost" style={{ backgroundColor: colors.surfaceVariant }} accessibilityLabel={`${t("common.cancel")}: ${t("memory.rolesTitle")}`} onPress={view.cancel}>{t("common.cancel")}</Button>
      </View>
    </View>
  );
}

/**
 * SOH-08: which agent roles may use this entry, and the choice of an owner. Drawn once for each entry (`key`).
 * `onView` tells at once whether a choice is open, each time something else stands here.
 * `locked`: the entry may be closed by what is on its way, so no choice is opened now.
 */
export function EntryRoles({ source, port, id, onView, locked }: {
  source: SavedSource; port: RolePort; id: string; onView?: (undecided: boolean) => void; locked?: () => boolean;
}) {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const [view, setView] = useState<RoleView>({ state: "loading" });
  const tell = useRef(onView);
  tell.current = onView;
  const { companyId } = source;
  useEffect(() => {
    const setting = roleSetting({ companyId, id, port, publish: next => {
      setView(next);
      tell.current?.(undecided(next));
    }, valid: () => member(source, getAuthSessionSnapshot(), companyId) && navigation.isFocused() && AppState.currentState === "active" });
    void setting.load();
    return () => setting.dispose();
  }, [source, port, companyId, id, navigation]);
  const outcome = view.state === "shown" ? view.outcome : undefined;
  const said = outcome ? t(SAID[outcome]) : view.state === "error" ? t("common.error") : "";
  useEffect(() => { if (said) announceCommand(said); }, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  const quiet = { color: colors.textSecondary };
  // Of its own: the buttons below belong to the entry, not to the roles.
  const button = { backgroundColor: colors.surfaceVariant };
  const now = { color: colors.textPrimary, fontSize: 16, lineHeight: 24 };
  return (
    <View testID="entry-roles" style={{ gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.surfaceVariant }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontWeight: "600" }}>{t("memory.rolesTitle")}</Text>
      <Text style={quiet}>{t("memory.rolesHelp")}</Text>
      {said ? <Text style={{ color: outcome === "done" ? colors.textSecondary : colors.danger }}>{said}</Text> : null}
      {view.state === "loading" && <Text style={quiet}>{t("common.loading")}</Text>}
      {view.state === "error" && <Button variant="ghost" style={button} accessibilityLabel={`${t("common.retry")}: ${t("memory.rolesTitle")}`} onPress={view.retry}>{t("common.retry")}</Button>}
      {view.state === "shown" && <>
        {view.roles?.length
          ? <ExactLine parts={around(roles => t("memory.rolesSome", { roles }), between(view.roles, " · "))} style={now} />
          : <Text style={now}>{t(view.roles ? "memory.rolesNone" : "memory.rolesAll")}</Text>}
        <Button variant="ghost" style={button} disabled={locked?.()} accessibilityLabel={`${t("memory.rolesChange")}: ${t("memory.rolesTitle")}`}
          onPress={() => { if (!locked?.()) view.choose(); }}>{t("memory.rolesChange")}</Button>
      </>}
      {view.state === "choosing" && <Choice view={view} />}
    </View>
  );
}
