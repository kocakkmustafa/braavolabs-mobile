import { useCallback, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { apiFetch } from "../lib/api";
import { useAppStore } from "../lib/store";
import { roomSession, type View as Snapshot } from "../lib/team-room";
import { roomLabels } from "../lib/teamRoomLabels";
import { useLocale } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";

export const TEAM_ROOMS = false;

export function TeamRoom({ company }: { company: string }) {
  const generation = useAppStore(s => s.sessionGeneration);
  const offline = useAppStore(s => s.offlineMode);
  if (offline || !/^[\w-]{1,64}$/.test(company)) return null;
  return <Panel key={generation + "/" + company} generation={generation} company={company} />;
}

function Panel({ company, generation }: { company: string; generation: number }) {
  const labels = roomLabels[useLocale()];
  const { colors } = useTheme();
  const [view, setView] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [joining, setJoining] = useState(false);
  const session = useRef<ReturnType<typeof roomSession> | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const focused = useRef(false);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    function reset() {
      lifetime.current?.abort();
      session.current?.stop();
      session.current = null;
      setView(null);
      setFailed(false);
      setJoining(false);
    }
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active") reset();
    });
    return () => {
      focused.current = false;
      subscription.remove();
      reset();
    };
  }, []));
  function join() {
    if (session.current) return;
    const controller = new AbortController();
    lifetime.current = controller;
    const live = () => {
      const state = useAppStore.getState();
      return focused.current && AppState.currentState === "active" && !controller.signal.aborted &&
        !!state.token && state.sessionGeneration === generation && !state.offlineMode;
    };
    if (!live()) return;
    setJoining(true);
    session.current = roomSession(company, async (path, body) => {
      if (!live()) throw new Error("Session ended");
      return apiFetch(path, {
        token: useAppStore.getState().token, method: body ? "POST" : "GET",
        body: JSON.stringify(body), signal: controller.signal, timeoutMs: 10000,
      });
    }, live, (snapshot, error) => {
      if (!snapshot) session.current = null;
      setView(snapshot);
      setFailed(error);
      setJoining(false);
    });
    void session.current.join();
  }
  const owner = view?.control.controllerUserId;
  const mine = view && owner === view.viewerUserId;
  return <View style={{ gap: 8, paddingVertical: 12 }}>
    <Text style={{ color: colors.textPrimary }}>{labels.title}</Text>
    {failed && <Text accessibilityRole="alert" style={{ color: colors.textPrimary }}>{labels.failed}</Text>}
    {!view ? <Button loading={joining} disabled={joining} onPress={join}>{labels.join}</Button> : <>
      {view.participants.map(p => {
        const name = p.userName.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "") + " (" + p.userId + ")";
        return <View key={p.userId}>
          <Text style={{ color: colors.textPrimary }}>{owner === p.userId ? labels.owner + " · " : ""}{name}</Text>
          {mine && owner !== p.userId && <Button variant="ghost"
            onPress={() => session.current?.command(view, "transfer", p.userId)}>{labels.transfer + " " + name}</Button>}
        </View>;
      })}
      {owner === null && <Button onPress={() => session.current?.command(view, "claim")}>{labels.claim}</Button>}
      {mine && <Button onPress={() => session.current?.command(view, "release")}>{labels.release}</Button>}
      <Button variant="ghost" onPress={() => session.current?.command(view, "leave")}>{labels.leave}</Button>
    </>}
  </View>;
}
