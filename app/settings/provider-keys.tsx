import { useCallback, useRef, useState, type ComponentRef } from "react";
import { Alert, AppState, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { GlassCard } from "../../components/GlassCard";
import { Input } from "../../components/Input";
import { MeshBackground } from "../../components/MeshBackground";
import { announceCommand } from "../../lib/announceCommand";
import { api } from "../../lib/api";
import { useT } from "../../lib/i18n";
import {
  MEMBER_PROVIDER_KEYS, MEMBER_PROVIDERS, MemberKeyError, memberKeys, validMemberKey, type MemberProvider,
} from "../../lib/memberProviderKeys";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useTheme } from "../../lib/useTheme";

/** EKP-03: my own provider key per team. A new sign-in starts from nothing. */
export default function ProviderKeysScreen() {
  const { colors } = useTheme();
  const t = useT();
  const generation = useAppStore((s) => s.sessionGeneration);
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={t("providerKeys.title")} />
      {MEMBER_PROVIDER_KEYS ? <ProviderKeys key={generation} /> : (
        <Text style={{ color: colors.textMuted, padding: 16 }}>{t("providerKeys.err.disabled")}</Text>
      )}
    </View>
  );
}

const CARD_PADDING = 16;
/** Android scrolls to the focused field by itself (250 ms) when the page gets shorter. Ours comes after it, or it is overwritten. */
const AFTER_OWN_SCROLL_MS = 300;

type Team = { id: string; name: string };
/** `at` places the text in the card of its provider: the list is longer than the screen. */
type Notice = { text: string; error: boolean; at: MemberProvider | null };

/**
 * The typed key lives only in this component's state, behind a masked field
 * without a "show" control. It is dropped when it is sent, when the form is
 * closed, when another team or provider is chosen, and whenever the app leaves
 * the foreground or the screen is left (before an app-switcher picture).
 */
export function ProviderKeys() {
  const { colors } = useTheme();
  const t = useT();
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [team, setTeam] = useState<string | null>(null);
  const [added, setAdded] = useState<MemberProvider[] | null>(null);
  const [editing, setEditing] = useState<MemberProvider | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The last read failed: offer a retry instead of an old list. */
  const [unread, setUnread] = useState(false);
  /** One number per visit and team: a late answer for an earlier one is dropped. */
  const visit = useRef(0);
  const sending = useRef(false);
  const shown = useRef(false);

  const page = useRef<ComponentRef<typeof ScrollView>>(null);
  /** From layout events: visible height of the page, height of the open form, lower edge of every card in the page's content. */
  const place = useRef<{ height: number; form: number; ends: Partial<Record<MemberProvider, number>> }>({ height: 0, form: 0, ends: {} });
  const revealing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The system shows only the field above the keyboard. This shows the open card down to its last button; in a low window, from the field on. */
  function reveal() {
    clearTimeout(revealing.current);
    if (!editing) return;
    revealing.current = setTimeout(() => {
      const { height, form, ends } = place.current;
      const end = ends[editing] ?? 0;
      page.current?.scrollTo({ y: Math.max(0, Math.min(end - height, end - CARD_PADDING - form - 8)), animated: true });
    }, Platform.OS === "android" ? AFTER_OWN_SCROLL_MS : 0);
  }
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  function pageLaidOut(height: number) {
    const before = place.current.height;
    place.current.height = height;
    if (height < before) reveal();
    else if (!Keyboard.isVisible()) clearTimeout(revealing.current);
  }
  /** Kept per card: a card opened again with the same frame as last time is not reported again. */
  function cardLaidOut(provider: MemberProvider, end: number) {
    const before = place.current.ends[provider] ?? 0;
    place.current.ends[provider] = end;
    if (provider === editing && end > before && Keyboard.isVisible()) reveal(); // A message in the card pushed its buttons down.
  }

  const say = (text: string, error: boolean, at: MemberProvider | null = null) => {
    setNotice({ text, error, at });
    // Android reads the live region below.
    if (Platform.OS === "ios") announceCommand(text);
  };
  /** An unknown fault reads differently for a list ("could not be loaded") and for a write ("not confirmed"). */
  const errorText = (err: unknown, unknown: "read" | "failed") =>
    t(`providerKeys.err.${err instanceof MemberKeyError && err.code !== "failed" ? err.code : unknown}`);
  const closeForm = () => { clearTimeout(revealing.current); setKey(""); setEditing(null); };

  /** Runs one request for this visit; its answer counts only while the visit and the sign-in are still current (then true). */
  async function during<T>(work: (token: string, current: () => boolean) => Promise<T>, done: (value: T) => void, failed: (err: unknown) => void) {
    const mine = visit.current;
    const session = getAuthSessionSnapshot();
    const current = () => mine === visit.current && isAuthSessionCurrent(session);
    if (!session.token) return false;
    try {
      const value = await work(session.token, current);
      if (current()) done(value);
    } catch (err) {
      if (current()) failed(err);
    }
    return current();
  }

  const readTeam = (id: string) => during(token => memberKeys.list(token, id), setAdded,
    err => { setUnread(true); say(errorText(err, "read"), true); });
  function openTeam(id: string) {
    if (sending.current) return;
    visit.current++;
    closeForm();
    setNotice(null);
    setUnread(false);
    setAdded(null);
    setTeam(id);
    void readTeam(id);
  }
  function load() {
    visit.current++;
    setNotice(null);
    setUnread(false);
    // Nothing from an earlier visit stays: a key may have changed on another device.
    setTeams(null);
    setAdded(null);
    void during(token => api.listCompanies(token), rows => {
      setTeams(rows.map(({ id, name }) => ({ id, name })));
      const chosen = rows.find(row => row.id === team) ?? (rows.length === 1 ? rows[0] : undefined);
      if (chosen) openTeam(chosen.id);
      else setTeam(null);
    }, () => { setUnread(true); say(t("providerKeys.err.read"), true); });
  }

  const loadRef = useRef(load);
  loadRef.current = load;
  useFocusEffect(useCallback(() => {
    shown.current = true;
    loadRef.current();
    const sub = AppState.addEventListener("change", state => { if (state !== "active") setKey(""); });
    // iOS shortens the page over the keyboard's animation and stops a scroll at the length it has by then: once more at its end.
    const opened = Keyboard.addListener("keyboardDidShow", () => revealRef.current());
    return () => {
      sub.remove();
      opened.remove();
      shown.current = false;
      visit.current++;
      setKey("");
      setEditing(null);
    };
  }, []));

  /** A write is never repeated by itself: after an unclear result the list is read again and the member decides. */
  async function write(id: string, provider: MemberProvider, work: (token: string, current: () => boolean) => Promise<void>, doneText: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    let here = false;
    try {
      here = await during(work, () => { closeForm(); say(doneText, false, provider); },
        err => say(errorText(err, "failed"), true, provider));
      // The result of the write stays on the screen. Without a fresh list the old one goes: it may be wrong now.
      if (here) here = await during(token => memberKeys.list(token, id), setAdded, () => { closeForm(); setAdded(null); setUnread(true); });
    } finally {
      sending.current = false;
      setBusy(false);
      // Left and back during the write or this read: that return could not read the list yet.
      if (!here && shown.current) loadRef.current();
    }
  }
  function save() {
    if (!team || !editing || sending.current) return;
    // A copied key often brings a line break or space at its ends.
    const value = key.trim();
    if (!validMemberKey(value)) { say(t("providerKeys.err.invalid"), true, editing); return; }
    setKey("");
    void write(team, editing, (token, current) => memberKeys.set(token, team, editing, value, current), t("providerKeys.saved"));
  }
  function askRemove(provider: MemberProvider) {
    if (!team || sending.current) return;
    const mine = visit.current;
    closeForm();
    Alert.alert(t("providerKeys.removeTitle", { provider: MEMBER_PROVIDERS[provider] }), t("providerKeys.removeBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("providerKeys.remove"), style: "destructive", onPress: () => {
        if (mine !== visit.current) return;
        void write(team, provider, (token, current) => memberKeys.remove(token, team, provider, current), t("providerKeys.removed"));
      } },
    ]);
  }

  const message = (notice: Notice) => (
    <Text role={notice.error ? "alert" : undefined} accessibilityLiveRegion="polite"
      style={{ color: notice.error ? colors.danger : colors.textPrimary, fontSize: 14, lineHeight: 20, marginBottom: 14 }}>
      {notice.text}
    </Text>
  );
  const label = { color: colors.textMuted, fontSize: 13, marginBottom: 8 } as const;
  return (
    // On both systems: the edge-to-edge window does not get shorter by itself on Android.
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
    {/* cssInterop={false}: through the styling wrapper the ref stays empty. */}
    <ScrollView cssInterop={false} ref={page} keyboardShouldPersistTaps="handled" onLayout={e => pageLaidOut(e.nativeEvent.layout.height)}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginBottom: 14 }}>{t("providerKeys.intro")}</Text>
      {notice && !(notice.at && added) && message(notice)}
      {!teams && (unread
        ? <Button variant="ghost" fullWidth onPress={load}>{t("common.retry")}</Button>
        : <Text style={label}>{t("common.loading")}</Text>)}
      {teams?.length === 0 && <Text style={label}>{t("providerKeys.noTeam")}</Text>}
      {!!teams?.length && (
        <GlassCard padding={16} style={{ marginBottom: 14 }}>
          <Text style={label}>{t("providerKeys.team")}</Text>
          {teams.map(({ id, name }) => (
            <Pressable key={id} cssInterop={false} onPress={() => openTeam(id)} disabled={busy}
              accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked: id === team, disabled: busy }}
              style={{ minHeight: 44, justifyContent: "center" }}>
              <Text style={{ color: id === team ? colors.primary : colors.textPrimary, fontSize: 15 }}>
                {id === team ? "● " : "○ "}{name}
              </Text>
            </Pressable>
          ))}
        </GlassCard>
      )}
      {teams && team && !added && (unread
        ? <Button variant="ghost" fullWidth onPress={() => openTeam(team)}>{t("common.retry")}</Button>
        : <Text style={label}>{t("common.loading")}</Text>)}
      {teams && team && added && (Object.keys(MEMBER_PROVIDERS) as MemberProvider[]).map(provider => {
        const name = MEMBER_PROVIDERS[provider];
        const has = added.includes(provider);
        const open = editing === provider;
        const action = t(has ? "providerKeys.replace" : "providerKeys.add");
        return (
          <GlassCard key={provider} padding={CARD_PADDING} style={{ marginBottom: 10 }}
            onLayout={e => cardLaidOut(provider, e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
            <Text style={{ color: colors.textPrimary, fontSize: 15, marginBottom: 2 }}>{name}</Text>
            <Text style={label}>{t(has ? "providerKeys.added" : "providerKeys.none")}</Text>
            {notice?.at === provider && message(notice)}
            {open && (
              <View style={{ gap: 10 }} onLayout={e => { place.current.form = e.nativeEvent.layout.height; }}>
                <Input secureTextEntry autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off"
                  textContentType="none" importantForAutofill="no" editable={!busy} maxLength={8200}
                  accessibilityLabel={t("providerKeys.field", { provider: name })} placeholder={t("providerKeys.field", { provider: name })}
                  value={key} onChangeText={setKey} onSubmitEditing={save} />
                <Button fullWidth onPress={save} loading={busy} disabled={!key}>{t("providerKeys.save")}</Button>
                <Button variant="ghost" fullWidth onPress={closeForm} disabled={busy}>{t("common.cancel")}</Button>
              </View>
            )}
            {!open && (
              <View style={{ gap: 10 }}>
                <Button variant="ghost" fullWidth disabled={busy} accessibilityLabel={`${name}: ${action}`}
                  onPress={() => { setKey(""); setNotice(null); setEditing(provider); }}>
                  {action}
                </Button>
                {has && (
                  <Button variant="danger" fullWidth disabled={busy} accessibilityLabel={`${name}: ${t("providerKeys.remove")}`}
                    onPress={() => askRemove(provider)}>
                    {t("providerKeys.remove")}
                  </Button>
                )}
              </View>
            )}
          </GlassCard>
        );
      })}
    </ScrollView>
    </KeyboardAvoidingView>
  );
}
