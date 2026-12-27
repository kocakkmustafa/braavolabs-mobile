import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { useLocale, useT } from "../lib/i18n";
import {
  changeStop, loadAgents, loadCompanies, loadStops, WHOLE_TEAM,
  type ChangeResult, type Choices, type Latch, type StopScope, type StopTarget,
} from "../lib/scopeStop";
import { scopeStopText, type ScopeStopCopyKey } from "../lib/scopeStopCopy";
import { saidRequest, type Said } from "../lib/refusal";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { RefusalText } from "./RefusalText";

const ASK: Record<StopScope, ScopeStopCopyKey> = { tenant: "askTeam", company: "askCompany", agent: "askAgent" };
const ASK_RELEASE: Record<StopScope, ScopeStopCopyKey> = { tenant: "askReleaseTeam", company: "askReleaseCompany", agent: "askReleaseAgent" };
const IS: Record<StopScope, ScopeStopCopyKey> = { tenant: "isTeam", company: "isCompany", agent: "isAgent" };
const NO_ROWS: Choices = { rows: [], complete: true };

/**
 * ONY-05: what is stopped on the server, by whom and since when; stop the whole team, a company or an agent; release.
 * Nothing is drawn until the server answered and while it answers 404. A list that cannot be read is "unknown", never
 * "nothing is stopped", and the stop stays usable then. Mount it with a key per session.
 */
export function ScopeStopSection({ token }: { token: string }) {
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  const say = (key: ScopeStopCopyKey, vars?: Record<string, string | number>) => scopeStopText(key, vars, locale);
  const [latches, setLatches] = useState<Latch[] | "off" | "unknown" | "loading" | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [companies, setCompanies] = useState<Choices>(NO_ROWS);
  const [company, setCompany] = useState<StopTarget | null>(null);
  const [agents, setAgents] = useState<Choices>(NO_ROWS);
  const [target, setTarget] = useState<StopTarget>(WHOLE_TEAM);
  const [note, setNote] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  const session = useRef(getAuthSessionSnapshot());
  const alive = useRef(true);
  /** Refs, not state: two presses in the same frame must not send two changes; only the newest read may draw. */
  const lock = useRef(false);
  const reads = useRef(0);
  const wanted = useRef("");
  const live = () => alive.current && isAuthSessionCurrent(session.current);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const refresh = useCallback(async () => {
    const read = ++reads.current;
    const got = await loadStops(token);
    if (alive.current && isAuthSessionCurrent(session.current) && read === reads.current) setLatches(got);
  }, [token]);
  useEffect(() => { void refresh(); }, [refresh]);

  if (latches === null || latches === "off") return null;

  const openChoices = async () => {
    setNote(null); setChoosing(true); setCompany(null); setAgents(NO_ROWS); setTarget(WHOLE_TEAM);
    const got = await loadCompanies(token);
    if (live()) setCompanies(got);
  };
  const chooseCompany = async (row: StopTarget) => {
    setCompany(row); setTarget(row); setAgents(NO_ROWS);
    wanted.current = row.id;
    const got = await loadAgents(token, row.id);
    if (live() && wanted.current === row.id) setAgents(got);
  };
  const said = (r: ChangeResult): Said =>
    r.kind === "refused" ? saidRequest(r.error) : { said: outcome(r), detail: null };
  const outcome = (r: Exclude<ChangeResult, { kind: "refused" }>): string =>
    r.kind === "stopped" ? [say("done", { count: r.stopped }), ...(r.failed ? [say("partial", { count: r.failed })] : [])].join(" ")
      : r.kind === "released" ? say(r.count ? "released" : "nothing") : say("unclear");
  const send = async (kind: "stop" | "release", on: StopTarget) => {
    if (lock.current || !live()) return;
    lock.current = true;
    setBusy(true); setNote(null);
    try {
      const result = await changeStop(token, kind, on);
      if (!live()) return;
      setChoosing(false);
      setNote(said(result));
      setLatches("loading");
      await refresh();
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const ask = (kind: "stop" | "release", on: StopTarget) => {
    if (lock.current) return;
    Alert.alert(say((kind === "stop" ? ASK : ASK_RELEASE)[on.scope], { name: on.name }), say(kind === "stop" ? "how" : "releaseHow"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: say(kind), style: kind === "stop" ? "destructive" : "default", onPress: () => void send(kind, on) },
    ]);
  };

  const body = { color: colors.textSecondary, fontFamily: "Inter_400Regular", fontSize: 13, lineHeight: 19 } as const;
  const strong = { color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14, lineHeight: 20 } as const;
  const option = (row: StopTarget, label: string, onPress: () => void, inset = 0) => {
    const checked = target.scope === row.scope && target.id === row.id;
    return (
      <Pressable
        key={`${row.scope}:${row.id}`} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked, disabled: busy }}
        disabled={busy} onPress={onPress}
        style={{ minHeight: 44, justifyContent: "center", paddingVertical: 8, paddingHorizontal: 12, marginStart: inset, borderRadius: 10, borderWidth: 1, borderColor: checked ? colors.danger : colors.outline }}
      >
        <Text style={checked ? strong : body}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <GlassCard style={{ marginBottom: 12, gap: 10 }}>
      <Text accessibilityRole="header" style={{ ...strong, fontSize: 15.5 }}>{say("title")}</Text>
      <Text style={body}>{say("note")}</Text>
      <View accessibilityLiveRegion="polite" style={{ gap: 10 }}>
        {typeof latches === "string" ? <Text style={body}>{say(latches)}</Text>
          : latches.length === 0 ? <Text style={body}>{say("none")}</Text>
            : latches.map(l => {
              const name = l.targetName ?? l.targetId;
              return (
                <View key={l.id} style={{ gap: 4 }}>
                  <Text style={strong}>{say(IS[l.scope], { name })}</Text>
                  <Text style={body}>{say("by", { who: l.engagedByName ?? l.engagedBy, when: new Date(l.engagedAt).toLocaleString(locale) })}</Text>
                  {l.reason ? <Text style={body}>{say("why", { reason: l.reason })}</Text> : null}
                  <Button
                    variant="ghost" disabled={busy} accessibilityLabel={`${say("release")}: ${l.scope === "tenant" ? say("team") : name}`}
                    onPress={() => ask("release", { scope: l.scope, id: l.targetId, name })}
                  >{say("release")}</Button>
                </View>
              );
            })}
      </View>
      {note ? <View accessibilityLiveRegion="polite"><RefusalText {...note} style={strong} /></View> : null}
      {choosing ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={say("scope")} style={{ gap: 8 }}>
          <Text style={strong}>{say("scope")}</Text>
          {option(WHOLE_TEAM, say("team"), () => { wanted.current = ""; setCompany(null); setAgents(NO_ROWS); setTarget(WHOLE_TEAM); })}
          {companies.rows.map(row => (
            <View key={row.id} style={{ gap: 8 }}>
              {option(row, say("company", { name: row.name }), () => void chooseCompany(row))}
              {company?.id === row.id ? agents.rows.map(a => option(a, say("agent", { name: a.name }), () => setTarget(a), 16)) : null}
            </View>
          ))}
          {companies.complete && agents.complete ? null : <Text style={body}>{say("partialList")}</Text>}
          <Button variant="danger" loading={busy} onPress={() => ask("stop", target)}>{say("stop")}</Button>
          <Button variant="ghost" disabled={busy} onPress={() => setChoosing(false)}>{t("common.cancel")}</Button>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <Button variant="danger" loading={busy} onPress={() => void openChoices()}>{say("stop")}</Button>
          <Button variant="ghost" disabled={busy} onPress={() => { setNote(null); setLatches("loading"); void refresh(); }}>{say("reload")}</Button>
        </View>
      )}
    </GlassCard>
  );
}
