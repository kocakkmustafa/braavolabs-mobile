import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { LTR_TEXT } from "../lib/bidi";
import {
  addGrant, GRANT_PROVIDERS, grantBody, loadImageModels, loadModelsPerApp, revokeGrant,
  type AppInstallation, type CallerGrant, type GrantProvider,
} from "../lib/callerGrants";
import { useLocale, useT } from "../lib/i18n";
import { removeInstallation } from "../lib/phoneInstallation";
import { phoneProofEnabled } from "../lib/callerStatement";
import { phoneProofText, type PhoneProofCopyKey } from "../lib/phoneProofCopy";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { Input } from "./Input";
import { phoneInstallation, useHeldInstallation, useOwnInstallation } from "./PhoneInstallation";
import { PhoneProofStep } from "./PhoneProofStep";

type Lists = Exclude<Awaited<ReturnType<typeof loadModelsPerApp>>, "off">;
const RESULT = { ok: "added", exists: "exists", limit: "limit", gone: "gone", connect: "connectFirst", refused: "refused", unclear: "unclear" } as const;
const REVOKED = { ok: "revoked", connect: "connectFirst", unclear: "unclear" } as const;
const providerName = (p: string) => GRANT_PROVIDERS[p as GrantProvider] ?? p;

/** EK1-06: which app of this person may use which model, and this phone's own proof. Mount it with a key per session. */
export function ModelsPerApp() {
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  const say = (key: PhoneProofCopyKey, vars?: Record<string, string>) => phoneProofText(key, vars, locale);
  const own = useOwnInstallation();
  const held = useHeldInstallation(); // a phone that holds a key is connected, whatever the server said to one request
  const phonesOnly = !phoneProofEnabled(); // sealed sessions alone: the connected phones and how to remove one
  const [view, setView] = useState<Lists | "loading" | "off" | "error">("loading");
  const [note, setNote] = useState<PhoneProofCopyKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ app: string; provider: GrantProvider; model: string; voice: string } | null>(null);
  const [models, setModels] = useState<string[] | "loading" | "error">("loading");
  const session = useRef(getAuthSessionSnapshot());
  const alive = useRef(true);
  /** Refs, not state: two presses in the same frame must not send two changes; only the newest read may draw. */
  const lock = useRef(false);
  const reads = useRef(0);
  const live = () => alive.current && isAuthSessionCurrent(session.current);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const refresh = useCallback(async () => {
    const read = ++reads.current;
    const mine = phoneInstallation?.held() ?? null;
    const got = await loadModelsPerApp(getAuthSessionSnapshot().token ?? "", !phoneProofEnabled()).catch(() => "error" as const);
    if (!alive.current || !isAuthSessionCurrent(session.current) || read !== reads.current) return;
    setView(got);
    // Taken away elsewhere: this phone stops saying that it can prove itself.
    if (!mine || typeof got !== "object") return;
    if (got.installations.some(i => i.applicationId === "phone:" + mine)) phoneInstallation?.listed(mine);
    else void phoneInstallation?.forget(mine);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const reload = () => { setView("loading"); void refresh(); };

  const change = async (work: (token: string) => Promise<PhoneProofCopyKey>) => {
    const token = getAuthSessionSnapshot().token;
    if (lock.current || !live() || !token) return;
    lock.current = true;
    setBusy(true); setNote(null);
    try {
      const said = await work(token);
      if (!live()) return;
      setNote(said);
      if (said === "added") setForm(null);
      await refresh();
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const ask = (title: string, how: string, action: string, onPress: () => void) => {
    if (!lock.current) Alert.alert(title, how, [{ text: t("common.cancel"), style: "cancel" }, { text: action, style: "destructive", onPress }]);
  };
  const askRemove = (id: string, name: string) => ask(say("askRemove", { name }), say(phonesOnly ? "removePhoneHow" : "removeHow"), say("remove"), () => void change(async token => {
    try { await removeInstallation(token, id); } catch { return "unclear"; }
    await phoneInstallation?.forget(id);
    return "removed";
  }));
  const askRevoke = (g: CallerGrant, name: string) => ask(say("askRevoke", { model: g.model, name }), say("revokeHow"), say("revoke"),
    () => void change(async token => REVOKED[await revokeGrant(token, g.id)]));
  const readModels = async () => {
    setModels("loading");
    const got = await loadImageModels(getAuthSessionSnapshot().token ?? "").catch(() => "error" as const);
    if (live()) setModels(got);
  };

  const body = { color: colors.textSecondary, fontFamily: "Inter_400Regular", fontSize: 13, lineHeight: 19 } as const;
  const strong = { color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14, lineHeight: 20 } as const;
  const when = (iso: string) => new Date(iso).toLocaleString(locale);
  const isOwn = (i: AppInstallation) => !!own && i.applicationId === "phone:" + own;
  const nameOf = (i: AppInstallation) => i.name ?? say(isOwn(i) ? "thisPhone" : i.app ?? "unknownApp");
  const option = (label: string, checked: boolean, onPress: () => void, ltr = false) => (
    <Pressable
      key={label} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked, disabled: busy }} disabled={busy} onPress={onPress}
      style={{ minHeight: 44, justifyContent: "center", paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: checked ? colors.primary : colors.outline }}
    >
      <Text style={[checked ? strong : body, ltr && LTR_TEXT]}>{label}</Text>
    </Pressable>
  );
  const grant = (g: CallerGrant, name: string) => (
    <View key={g.id} style={{ gap: 4 }}>
      <Text style={[strong, LTR_TEXT]}>{`${providerName(g.provider)} · ${g.model}`}</Text>
      {g.voice ? <Text style={body}>{say("voiceIs", { voice: `⁦${g.voice}⁩` })}</Text> : null}
      <Text style={body}>{say("granted", { when: when(g.grantedAt) })}</Text>
      <Button variant="ghost" disabled={busy} accessibilityLabel={`${say("revoke")}: ${providerName(g.provider)} ${g.model}${g.voice ? ` ${g.voice}` : ""}, ${name}`}
        onPress={() => askRevoke(g, name)}>{say("revoke")}</Button>
    </View>
  );
  const field = (label: PhoneProofCopyKey, value: string, set: (v: string) => void) => (
    <View style={{ gap: 4 }}>
      <Text style={strong}>{say(label)}</Text>
      <Input accessibilityLabel={say(label)} accessibilityHint={say("exact")} placeholder={say("exact")} autoCapitalize="none" autoCorrect={false}
        editable={!busy} value={value} onChangeText={set} />
    </View>
  );

  const lists = typeof view === "object" ? view : null;
  const known = new Set(lists?.installations.map(i => i.applicationId));
  const others = lists?.grants.filter(g => !known.has(g.applicationId)) ?? [];
  const ready = form && grantBody(form.app, form.provider, form.model, form.voice);

  return (
    <View style={{ gap: 12 }}>
      <GlassCard><PhoneProofStep onChange={() => { setNote(null); void refresh(); }} /></GlassCard>
      {!phonesOnly && <Text style={body}>{say("intro")}</Text>}
      {note && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={strong}>{note === "connectFirst" && held ? t("digest.err.generic") : say(note, { screen: say("title") })}</Text>}
      {typeof view === "string" ? (
        <GlassCard style={{ gap: 10 }}>
          <Text accessibilityLiveRegion="polite" style={body}>{say(view)}</Text>
          {view !== "loading" && <Button variant="ghost" onPress={reload}>{say("reload")}</Button>}
        </GlassCard>
      ) : <>
        <Text accessibilityRole="header" style={{ ...strong, fontSize: 15.5 }}>{say(phonesOnly ? "phones" : "apps")}</Text>
        {view.installations.length === 0 && <Text style={body}>{say(phonesOnly ? "noPhones" : "noApps")}</Text>}
        {view.installations.map(i => {
          const name = nameOf(i), grants = view.grants.filter(g => g.applicationId === i.applicationId);
          return (
            <GlassCard key={i.applicationId} style={{ gap: 10 }}>
              <Text accessibilityRole="header" style={strong}>{name}</Text>
              <Text style={body}>{[say(isOwn(i) ? "thisPhone" : i.app ?? "unknownApp"), say("since", { when: when(i.enrolledAt) })].join("\n")}</Text>
              {grants.length ? grants.map(g => grant(g, name)) : !phonesOnly && <Text style={body}>{say("none")}</Text>}
              {i.applicationId.startsWith("phone:") && (
                <Button variant="danger" disabled={busy} accessibilityLabel={`${say("remove")}: ${name}`}
                  onPress={() => askRemove(i.applicationId.slice(6), name)}>{say("remove")}</Button>
              )}
            </GlassCard>
          );
        })}
        {others.length > 0 && (
          <GlassCard style={{ gap: 10 }}>
            <Text accessibilityRole="header" style={strong}>{say("others")}</Text>
            {others.map(g => grant(g, `⁦${g.applicationId}⁩`))}
          </GlassCard>
        )}
        {form ? (
          <GlassCard style={{ gap: 10 }}>
            <Text accessibilityRole="header" style={strong}>{say("add")}</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={say("app")} style={{ gap: 8 }}>
              <Text style={strong}>{say("app")}</Text>
              {view.installations.map(i => (
                <View key={i.applicationId}>{option(nameOf(i), form.app === i.applicationId, () => setForm({ ...form, app: i.applicationId }))}</View>
              ))}
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel={say("provider")} style={{ gap: 8 }}>
              <Text style={strong}>{say("provider")}</Text>
              {(Object.keys(GRANT_PROVIDERS) as GrantProvider[]).map(p =>
                option(GRANT_PROVIDERS[p], form.provider === p, () => setForm({ ...form, provider: p, model: "", voice: "" })))}
            </View>
            {form.provider === "FAL" ? (
              <View accessibilityRole="radiogroup" accessibilityLabel={say("model")} style={{ gap: 8 }}>
                <Text style={strong}>{say("model")}</Text>
                {typeof models === "string" ? <>
                  <Text accessibilityLiveRegion="polite" style={body}>{say(models === "error" ? "noModels" : "loading")}</Text>
                  {models === "error" && <Button variant="ghost" onPress={() => void readModels()}>{say("reload")}</Button>}
                </> : models.map(m => option(m, form.model === m, () => setForm({ ...form, model: m }), true))}
              </View>
            ) : <>
              {form.provider === "ELEVENLABS" && field("model", form.model, model => setForm({ ...form, model }))}
              {field("voice", form.voice, voice => setForm({ ...form, voice }))}
            </>}
            <Button loading={busy} disabled={!ready} onPress={() => { if (ready) void change(async token => RESULT[await addGrant(token, ready)]); }}>{say("allow")}</Button>
            <Button variant="ghost" disabled={busy} onPress={() => setForm(null)}>{t("common.cancel")}</Button>
          </GlassCard>
        ) : !phonesOnly && view.installations.length > 0 && (
          <Button disabled={busy} onPress={() => {
            setNote(null);
            setForm({ app: view.installations[0].applicationId, provider: "FAL", model: "", voice: "" });
            void readModels();
          }}>{say("add")}</Button>
        )}
        <Button variant="ghost" disabled={busy} onPress={reload}>{say("reload")}</Button>
      </>}
    </View>
  );
}
