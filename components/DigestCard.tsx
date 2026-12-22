import { useCallback, useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { api, type Pipeline } from "../lib/api";
import { useT } from "../lib/i18n";
import { currency } from "../lib/format";
import { useTheme } from "../lib/useTheme";
import {
  canEditDigest, hasDigestRoute, isStaleRead, parseCeilingInput, readDigestState, saveDigest, type DigestState, type SaveResult,
} from "../lib/digestControl";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { Toggle } from "./Toggle";

// Set by the first server that has the digest route; until then every card asks before it offers the controls.
let routeSeen = false;

/**
 * SOH-09 d: scheduled digest on/off and cost limit. Owner and admin see the controls, everyone
 * else only the state. What is shown after a save is what the server reads back, not what was typed.
 * A server without the route (404) hides the card; the controls wait for that answer.
 */
export function DigestCard({ pipeline, token, readStartedAt }: { pipeline: Pipeline; token: string; /** When the read that produced `pipeline` was started (performance.now()). */ readStartedAt: number }) {
  const { colors } = useTheme();
  const t = useT();
  const [state, setState] = useState<DigestState>(() => readDigestState(pipeline));
  const [role, setRole] = useState<string | null | undefined>(undefined); // undefined = loading, null = could not be read
  const [enabled, setEnabled] = useState(state.kind === "on");
  const [text, setText] = useState(state.kind === "on" && state.maxCostUsd !== null ? String(state.maxCostUsd) : "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [routeKnown, setRouteKnown] = useState(routeSeen);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const lastSaveEnd = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let live = true;
    api.me(token).then((me) => { if (live) setRole(typeof me.role === "string" && me.role !== "" ? me.role : null); }).catch(() => { if (live) setRole(null); });
    return () => { live = false; };
  }, [token]);

  const config = pipeline.config;
  useEffect(() => {
    // A refresh that lands while a save is running is ignored: the save ends with its own server read.
    if (inFlight.current) return;
    // A read that started before the last save ended may carry the old value: never let it overwrite the read-back.
    if (isStaleRead(readStartedAt, lastSaveEnd.current)) return;
    const next = readDigestState({ config });
    setNotice(null);
    setState(next); setEnabled(next.kind === "on");
    setText(next.kind === "on" && next.maxCostUsd !== null ? String(next.maxCostUsd) : "");
  }, [config, readStartedAt]);

  const adopt = useCallback((next: DigestState) => {
    setState(next);
    setEnabled(next.kind === "on");
    setText(next.kind === "on" && next.maxCostUsd !== null ? String(next.maxCostUsd) : "");
  }, []);

  const scheduled = (pipeline.trigger ?? "").toUpperCase() === "SCHEDULED";
  const editable = canEditDigest(role) && scheduled && state.kind !== "unknown";
  useEffect(() => {
    // Only who may edit asks: the server logs every refused permission.
    if (!editable || routeKnown) return;
    let live = true;
    void hasDigestRoute(() => api.probePipelineDigest(token, pipeline.id)).then((has) => {
      if (!live) return;
      if (has) { routeSeen = true; setRouteKnown(true); } else setHidden(true);
    });
    return () => { live = false; };
  }, [editable, routeKnown, token, pipeline.id]);

  if (hidden || state.kind === "unknown") return null;
  // Only a scheduled job can be a digest: no card on one that is not (and is not marked), a plain note on a marked one.
  if (!scheduled && state.kind !== "on") return null;

  const describe = (s: DigestState): string => {
    if (s.kind === "off") return t("digest.stateOff");
    if (s.kind === "unreadable") return t("digest.stateUnreadable");
    if (s.kind !== "on") return "";
    return s.maxCostUsd === null ? t("digest.stateOnNoLimit") : t("digest.stateOnLimit", { amount: currency(s.maxCostUsd) });
  };

  const onSave = async () => {
    if (inFlight.current) return;
    const ceiling = enabled ? parseCeilingInput(text) : null;
    if (ceiling === "invalid") { setNotice(t("digest.limitInvalid")); return; }
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    const result: SaveResult = await saveDigest(
      { patch: (ask) => api.setPipelineDigest(token, pipeline.id, ask), read: () => api.getPipeline(token, pipeline.id) },
      pipeline.id, { enabled, maxCostUsd: ceiling },
    );
    inFlight.current = false;
    lastSaveEnd.current = performance.now();
    if (!alive.current) return;
    setBusy(false);
    if (result.kind === "noRoute") { setHidden(true); return; }
    if (result.state) adopt(result.state); // no read-back: keep what is shown (a refused read may predate the last save)
    if (result.kind === "saved") setNotice(t("digest.saved", { state: describe(result.state) }));
    else if (result.kind === "refused") setNotice(t(result.key));
    else setNotice(t(result.state ? "digest.err.unsure" : "digest.err.unsureNoRead"));
  };

  return (
    <GlassCard padding={14} style={{ marginBottom: 12, gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14 }}>
        {t("digest.title")}
      </Text>
      <Text style={{ color: colors.textSecondary, fontFamily: "Inter_400Regular", fontSize: 13 }}>{describe(state)}</Text>
      {editable ? routeKnown && (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ color: colors.textPrimary, fontSize: 13, flexShrink: 1 }}>{t("digest.toggle")}</Text>
            <Toggle value={enabled} onValueChange={setEnabled} disabled={busy} accessibilityLabel={t("digest.toggle")} />
          </View>
          {enabled ? (
            <TextInput
              value={text} onChangeText={setText} keyboardType="decimal-pad" autoCorrect={false} editable={!busy}
              accessibilityLabel={t("digest.limitLabel")} placeholder={t("digest.limitLabel")}
              placeholderTextColor={colors.textMuted}
              style={{ color: colors.textPrimary, borderColor: colors.glassBorder, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 16 }}
            />
          ) : null}
          <Text style={{ color: colors.textFaint, fontSize: 11, lineHeight: 16 }}>{t("digest.hint")}</Text>
          <Button onPress={onSave} loading={busy} disabled={busy}>{t("digest.save")}</Button>
        </View>
      ) : (
        <Text style={{ color: colors.textFaint, fontSize: 11, lineHeight: 16 }}>
          {!scheduled ? t("digest.err.notScheduled") : role === undefined ? "" : role === null ? t("digest.roleUnread") : t("digest.readOnly")}
        </Text>
      )}
      {notice ? <Text accessibilityRole="alert" style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 18 }}>{notice}</Text> : null}
    </GlassCard>
  );
}
