import { useEffect, useState } from "react";
import { AppState, Image, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import { api } from "../lib/api";
import { fileType, keptMedia, whyNot, type MediaKind } from "../lib/keptMedia";
import { writeKeptMedia } from "../lib/keptMediaFile";
import { formatDate, useT } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";

/** The room of a file is the same before, while and after it comes: nothing under it moves, least of all a button that approves. */
const HEIGHT = { sound: 132, other: 260 };

type State = { at: "idle" | "loading" | "making" | "failed" | "tooLarge" | "gone" | "error" } | { at: "ready"; uri: string; kind: MediaKind };

/** The player that sounds now: one that starts stops it. */
let sounding: { pause: () => void } | null = null;

function Player({ uri, play, label, onError }: { uri: string; play: boolean; label: string; onError: () => void }) {
  const navigation = useNavigation();
  // The file can arrive after the person has gone on: then nothing starts by itself.
  const player = useVideoPlayer(uri, (made) => { if (play && navigation.isFocused() && AppState.currentState === "active") made.play(); });
  useEffect(() => {
    const claim = () => {
      if (sounding && sounding !== player) sounding.pause();
      sounding = player;
    };
    const playing = player.addListener("playingChange", (event) => { if (event.isPlaying) claim(); });
    // Started before this listened.
    if (player.playing) claim();
    const status = player.addListener("statusChange", (event) => { if (event.status === "error") onError(); });
    // Another screen over this one: nothing goes on playing behind it.
    const blur = navigation.addListener("blur", () => player.pause());
    return () => { playing.remove(); status.remove(); blur(); if (sounding === player) sounding = null; };
  }, [player, navigation, onError]);
  return <VideoView player={player} nativeControls contentFit="contain" accessibilityLabel={label} style={{ width: "100%", height: "100%" }} />;
}

/**
 * One kept file. A picture comes by itself, a sound or a video of a run (`kind`) on a press. Without `kind` the file
 * itself says what it is and comes by itself, unless `onPress` asks for a press first (a long list).
 */
export function KeptMediaBox({ id, kind, name = "", until = null, onPress = false }: {
  id: string; kind?: MediaKind; name?: string; until?: string | null; onPress?: boolean;
}) {
  const t = useT();
  const { colors } = useTheme();
  // Not the token itself: a renewed session must not stop a sound that plays.
  const account = useAppStore((s) => (s.token ? `${s.sessionGeneration}:${s.tenantId}` : null));
  // Decided when the box appears: a draft that is answered meanwhile keeps its picture.
  const [waits] = useState(onPress);
  const alone = kind ? kind === "picture" : !waits;
  // Each press is a new try; 0 is no press yet.
  const [tries, setTries] = useState(0);
  const [state, setState] = useState<State>({ at: alone ? "loading" : "idle" });
  const [fail] = useState(() => () => setState({ at: "error" }));

  useEffect(() => {
    const token = useAppStore.getState().token;
    if (account === null || !token || (!alone && !tries)) return;
    const stop = new AbortController();
    let remove = () => {};
    setState({ at: "loading" });
    api.mediaFile(token, id, stop.signal).then((file) => {
      const type = fileType(file.type);
      if (stop.signal.aborted) return;
      if (!type || (kind && type.kind !== kind)) return fail();
      const written = writeKeptMedia(file.bytes, type.ending);
      remove = written.remove;
      setState({ at: "ready", uri: written.uri, kind: type.kind });
    }).catch((error) => { if (!stop.signal.aborted) setState({ at: whyNot(error) }); });
    return () => { stop.abort(); remove(); setState({ at: alone ? "loading" : "idle" }); };
  }, [account, id, kind, alone, tries, fail]);

  const ready = state.at === "ready" ? state : null;
  const named = (what: string) => `${what}${name ? ` · ${name}` : ""}`;
  // The title stays the same line when the file has said what it is.
  const title = named(t(`keptMedia.${kind ?? "attached"}`));
  const label = named(t(`keptMedia.${ready?.kind ?? kind ?? "attached"}`));
  const press = state.at === "idle" ? (kind === "sound" ? "listen" : "watch")
    : state.at === "making" ? "look" : state.at === "error" || (state.at === "loading" && tries) ? "again" : null;
  const small = { color: colors.textSecondary, fontSize: 12.5, lineHeight: 18, fontFamily: "Inter_400Regular", textAlign: "center" as const };

  return (
    <View testID="kept-media-file" style={{ gap: 6 }}>
      <Text style={{ color: colors.textPrimary, fontSize: 13, fontFamily: "Inter_500Medium" }}>{title}</Text>
      {/* The sound box grows with very large text, so that its button is whole. */}
      <View style={{ ...(kind !== "sound" ? { height: HEIGHT.other } : ready ? { height: HEIGHT.sound } : { minHeight: HEIGHT.sound }), borderRadius: 10, overflow: "hidden", backgroundColor: colors.selected, justifyContent: "center" }}>
        {ready?.kind === "picture" ? (
          <Image source={{ uri: ready.uri }} resizeMode="contain" accessible accessibilityRole="image" accessibilityLabel={label} onError={fail} style={{ width: "100%", height: "100%" }} />
        ) : ready ? (
          <Player key={ready.uri} uri={ready.uri} play={tries > 0 && !alone} label={label} onError={fail} />
        ) : (
          <View style={{ gap: 8, padding: 10, alignItems: "center" }}>
            {state.at === "idle" ? null : <Text accessibilityLiveRegion="polite" style={small}>{t(`keptMedia.${state.at}`)}</Text>}
            {press ? (
              <Button variant="ghost" disabled={state.at === "loading"} accessibilityLabel={`${t(`keptMedia.${press}`)}: ${label}`} onPress={() => setTries((n) => n + 1)}>
                {t(`keptMedia.${press}`)}
              </Button>
            ) : null}
          </View>
        )}
      </View>
      {until ? <Text style={{ ...small, textAlign: "auto" }}>{t("keptMedia.until", { date: formatDate(until, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) })}</Text> : null}
    </View>
  );
}

/** What the agents of a run made. Stands last on the page of a run: nothing for a run that made none. */
export default function KeptMedia({ run }: { run: unknown }) {
  const t = useT();
  const { colors } = useTheme();
  const files = keptMedia(run);
  if (!files.length) return null;
  return (
    <View testID="kept-media" style={{ gap: 12, marginTop: 14, padding: 14, borderRadius: 14, backgroundColor: colors.surface }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 15, fontFamily: "Inter_600SemiBold" }}>{t("keptMedia.title")}</Text>
      <Text style={{ color: colors.textSecondary, fontSize: 12.5, lineHeight: 18, fontFamily: "Inter_400Regular" }}>{t("keptMedia.note")}</Text>
      {files.map((f) => <KeptMediaBox key={f.id} id={f.id} kind={f.kind} name={f.step} until={f.until} />)}
    </View>
  );
}
