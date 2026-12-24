import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, NativeModules, Platform, Switch, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { ApiError, apiFetch, type HealthData } from "../lib/api";
import { getAuthSessionSnapshot } from "../lib/store";
import { boundPendingCount, listCut } from "../lib/lockPending";
import { createLockFeed, LOCK_STATUS, SHORTCUT_STATUS, WATCH_STATUS, type LockBridge, type LockSample } from "../lib/lockStatus";

type Props = { generation: number; /** null: the last read gave no usable numbers. undefined: put away while the app is in the background. */
  sample: LockSample | null | undefined; refresh(): void };

export function LockStatusControl(props: Props) {
  if ((!LOCK_STATUS && !SHORTCUT_STATUS && !WATCH_STATUS) || Platform.OS !== "ios" || process.env.EXPO_PUBLIC_MOCK === "1") return null;
  const lock = LOCK_STATUS ? NativeModules.BraavoStatus as LockBridge | undefined : undefined;
  const shortcut = SHORTCUT_STATUS ? NativeModules.BraavoShortcutStatus as LockBridge | undefined : undefined;
  const watch = WATCH_STATUS ? NativeModules.BraavoWatchStatus as LockBridge | undefined : undefined;
  return (
    <>
      {typeof lock?.publishChecked === "function" && typeof lock.clear === "function" && <Control key={`lock-${props.generation}`} {...props} bridge={lock} destination="lock" />}
      {typeof watch?.publishChecked === "function" && typeof watch.clear === "function" && <Control key={`watch-${props.generation}`} {...props} bridge={watch} destination="watch" />}
      {typeof shortcut?.publishChecked === "function" && typeof shortcut.clear === "function" && <Control key={`shortcut-${props.generation}`} {...props} bridge={shortcut} destination="shortcut" />}
    </>
  );
}

function Control({ generation, sample, refresh, bridge, destination }: Props & { bridge: LockBridge; destination: "lock" | "watch" | "shortcut" }) {
  const navigation = useNavigation();
  const t = useT();
  const { colors } = useTheme();
  const [state, setState] = useState<"off" | "pending" | "active" | "denied">("off");
  const enabled = state === "active" || state === "pending";
  const feed = useRef<ReturnType<typeof createLockFeed> | null>(null);
  const [visit, setVisit] = useState(0);
  const epoch = useRef(0);
  useLayoutEffect(() => {
    const instance = createLockFeed(bridge, () => {
      const owner = getAuthSessionSnapshot();
      return !!owner.token && owner.generation === generation && navigation.isFocused() && AppState.currentState === "active";
    }, setState, destination);
    feed.current = instance;
    instance.stop();
    const off = navigation.addListener("blur", () => {
      setVisit(++epoch.current);
      instance.stop();
      setState("off");
    });
    let inBackground = false;
    const subscription = destination === "lock" && AppState.addEventListener("change", phase => {
      if (phase !== "background") {
        inBackground = false;
        return instance.cancelRefresh();
      }
      if (inBackground) return;
      inBackground = true;
      const { token } = getAuthSessionSnapshot();
      if (!token) return;
      const refreshOnce = () => instance.background(() => {
        const owner = getAuthSessionSnapshot();
        return owner.token === token && owner.generation === generation && navigation.isFocused() &&
          AppState.currentState === "background";
      }, async signal => {
        const options = { token, signal, cache: "no-store", redirect: "error", expectedStatus: 200,
          skipAuthRefresh: true, headers: { "Cache-Control": "no-store" } } as const;
        let cut = false;
        const [metrics, runs, approvals] = await Promise.all([
          apiFetch<HealthData>("/dashboard/health", options),
          apiFetch<{ runs: unknown[] }>("/dashboard/runs?limit=1&offset=0", options),
          apiFetch<unknown[]>("/approvals?status=PENDING", { ...options, onResponseHeaders: headers => { cut = listCut(headers); } }),
        ]).catch(error => {
          // The sign-in token ran out while the phone was locked. It is renewed when the app is in front again.
          if (error instanceof ApiError && error.status === 401) return [null, null, null] as const;
          throw error;
        });
        if (!metrics) return null;
        if (!Array.isArray(runs?.runs) || !Array.isArray(approvals)) throw new Error("Status unavailable");
        const pending = boundPendingCount(metrics.pendingApprovals, approvals, Date.now(), cut);
        if (pending === null) throw new Error("Status unavailable");
        return { active: metrics.activeRuns, pending };
      });
      const onPush = () => {
        if (!inBackground) return;
        instance.onWake(onPush);
        refreshOnce();
      };
      instance.onWake(onPush);
      refreshOnce();
    });
    return () => { if (subscription) subscription.remove(); off(); feed.current = null; instance.stop(); };
  }, [generation, bridge, navigation, destination]);

  useEffect(() => {
    // The lock screen keeps its numbers when the app leaves the front; the background reads renew or end them.
    if (sample === undefined && destination === "lock") return;
    if (feed.current && !feed.current.update(sample ?? null, Date.now(), t("dashboard.kpiActiveRuns"), t("dashboard.pendingApprovals"))) {
      setState(previous => previous === "denied" ? previous : "off");
    }
  }, [sample, t, destination]);

  const unavailable = !sample || (destination === "lock" && !sample.active && !sample.pending);
  const label = t(destination === "shortcut" ? "dashboard.shortcutStatus" : destination === "watch" ? "dashboard.watchStatus" : "dashboard.lockStatus");
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 10 }}>
      <Text style={{ flex: 1, color: colors.textPrimary }}>{label}
        {state === "denied" && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{` · ${t(destination === "shortcut" ? "dashboard.shortcutUnavailable" : destination === "watch" ? "dashboard.watchUnavailable" : "dashboard.lockUnavailable")}`}</Text>}
        {state === "pending" && ` · ${t("common.loading")}`}
      </Text>
      <Switch accessibilityLabel={label} value={enabled} disabled={!enabled && unavailable} onValueChange={next => {
        if (!feed.current || epoch.current !== visit || next === enabled || (next && unavailable)) return;
        setVisit(++epoch.current);
        if (!next) { feed.current.stop(); setState("off"); }
        else if (feed.current.enable(Date.now())) {
          setState("pending");
          refresh();
        }
      }} />
    </View>
  );
}
