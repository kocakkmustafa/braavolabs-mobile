import { MEMORY_EDIT_RECOVERY } from "../lib/memoryRecovery";
import { MemoryEdit } from "./MemoryEdit";
import { decides, SAVED_MEMORY_EDIT } from "../lib/memoryEdit";
import { createContext, useContext, useLayoutEffect, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { useLocale, useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import type { OfferedRoles } from "../lib/memoryRoles";
import { member, savedReader, type SavedSource, type SavedView } from "../lib/savedMemory";
import { Button } from "./Button";
import { EntryRoles } from "./EntryRoles";

// No default transport. List and detail are independent of candidate consent.
export const SavedSourceContext = createContext<SavedSource | null>(null);
type Panel = { source: SavedSource; reader: ReturnType<typeof savedReader>; view: SavedView };

/** One entry in full, its correction and its roles. Drawn once for each entry (`key`). */
function Detail({ source, reader, view, roles }: {
  source: SavedSource; reader: Panel["reader"]; view: Extract<SavedView, { state: "detail" }>; roles: OfferedRoles;
}) {
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  const [choosing, setChoosing] = useState(false);
  const { entry, editor, editFailed } = view;
  // A decision about the correction closes the entry, and the open choice of roles would be gone with it.
  const held = choosing && (editFailed || (!!editor && decides(editor)));
  const secondary = { color: colors.textSecondary };
  return <>
    <Text style={secondary}>{new Date(entry.updatedAt).toLocaleString(locale)}</Text>
    <Text style={{ color: colors.textPrimary, fontSize: 16, lineHeight: 24 }}>{entry.content}</Text>
    {editor && <MemoryEdit editor={editor} original={entry.content} held={held} />}
    {editFailed && <Text accessibilityRole="alert" style={secondary}>{t("common.error")}</Text>}
    {held && <Text accessibilityLiveRegion="polite" style={secondary}>{t("memory.rolesOpen")}</Text>}
    {roles && roles !== "asked" && (
      <EntryRoles source={source} port={roles} id={entry.id} locked={reader.busy}
        onView={open => { reader.setChoosing(open); setChoosing(open); }} />
    )}
  </>;
}

export function SavedMemory({ companyId, roles }: { companyId: string; roles?: OfferedRoles }) {
  const source = useContext(SavedSourceContext);
  const generation = useAppStore(s => s.sessionGeneration);
  const navigation = useNavigation();
  const [panel, show] = useState<Panel | null>(null);
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  useLayoutEffect(() => {
    if (!source || !member(source, getAuthSessionSnapshot(), companyId)) {
      show(null);
      return;
    }
    const reader = savedReader(source, companyId, getAuthSessionSnapshot,
      () => navigation.isFocused() && AppState.currentState === "active",
      view => show({ source, reader, view }), SAVED_MEMORY_EDIT, MEMORY_EDIT_RECOVERY);
    const off = navigation.addListener("blur", reader.close);
    const background = AppState.addEventListener("change", state => { if (state !== "active") reader.close(); });
    show({ source, reader, view: reader.initial });
    return () => { off(); background.remove(); reader.dispose(); };
  }, [source, generation, companyId, navigation]);

  if (!source || panel?.source !== source || !member(source, getAuthSessionSnapshot(), companyId)) return null;
  const { reader, view } = panel;
  const list = () => void reader.read(view);
  if (view.state === "closed") {
    return <Button variant="ghost" onPress={list}>{t("memory.saved")}</Button>;
  }
  const primary = { color: colors.textPrimary, fontSize: 16, lineHeight: 24 };
  const secondary = { color: colors.textSecondary };
  return (
    <View style={{ backgroundColor: colors.surface, padding: 16, marginBottom: 16, borderRadius: 14, gap: 12 }}>
      <Text accessibilityRole="header" style={primary}>{t("memory.saved")}</Text>
      {view.state === "loading" && <Text style={secondary}>{t("common.loading")}</Text>}
      {view.state === "error" && <>
        <Text accessibilityRole="alert" style={secondary}>{t("common.error")}</Text>
        <Button onPress={list}>{t("common.retry")}</Button>
      </>}
      {view.state === "list" && (view.rows.length === 0
        ? <Text style={secondary}>{t("memory.empty")}</Text>
        : view.rows.map(row => (
          <Pressable key={row.id} accessibilityRole="button" onPress={() => void reader.read(view, row.id)}
            style={{ paddingVertical: 8, minHeight: 48 }}>
            <Text style={primary} numberOfLines={2}>{row.content}</Text>
            <Text style={secondary}>{new Date(row.updatedAt).toLocaleString(locale)}</Text>
          </Pressable>
        )))}
      {view.state === "list" && view.editFailed && <Text accessibilityRole="alert" style={secondary}>{t("common.error")}</Text>}
      {view.state === "list" && reader.pending && (
        <Button variant="ghost" onPress={() => void reader.pending?.(view)}>{t("memory.pending")}</Button>
      )}
      {view.state === "pending" && <>
        <Text accessibilityRole="header" style={primary}>{t("memory.pending")}</Text>
        {view.items.length === 0 && <Text style={secondary}>{t("memory.noPending")}</Text>}
        {view.items.map(item => (
          <Pressable key={item.candidateId} accessibilityRole="button" style={{ minHeight: 48 }}
            onPress={() => void reader.read(view, item.id)}>
            <Text style={primary}>{t("memory.reviewEdit")}</Text>
            <Text style={secondary}>{item.candidateId}</Text>
          </Pressable>
        ))}
        {view.nextCursor && <Button onPress={() => void reader.pending?.(view)}>{t("memory.next")}</Button>}
        <Button variant="ghost" onPress={list}>{t("common.back")}</Button>
      </>}
      {view.state === "detail" && <>
        <Detail key={view.entry.id} source={source} reader={reader} view={view} roles={roles} />
        <Button variant="ghost" onPress={list}>{t("common.back")}</Button>
      </>}
      <Button variant="ghost" onPress={reader.close}>{t("common.cancel")}</Button>
    </View>
  );
}
