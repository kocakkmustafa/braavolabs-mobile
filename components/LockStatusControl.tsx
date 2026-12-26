import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, NativeModules, Platform, Switch, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { ApiError, apiFetch, type HealthData } from "../lib/api";
import { getAuthSessionSnapshot } from "../lib/store";
import { boundPendingCount, listCut } from "../lib/lockPending";
import { createLockFeed, LOCK_STATUS, SHORTCUT_STATUS, type LockBridge, type LockSample, type LockUnanswered } from "../lib/lockStatus";

type Props = { generation: number; /** null: the last read gave no usable numbers. undefined: put away while the app is in the background. */
  sample: LockSample | LockUnanswered | null | undefined; refresh(): void };

export function LockStatusControl(props: Props) {
  if ((!LOCK_STATUS && !SHORTCUT_STATUS) || Platform.OS !== "ios" || process.env.EXPO_PUBLIC_MOCK === "1") return null;
  const lock = LOCK_STATUS ? NativeModules.BraavoStatus as LockBridge | undefined : undefined;
  const shortcut = SHORTCUT_STATUS ? NativeModules.BraavoShortcutStatus as LockBridge | undefined : undefined;
  return (
    <>
      {typeof lock?.publishChecked === "function" && typeof lock.clear === "function" && <Control key={`lock-${props.generation}`} {...props} bridge={lock} destination="lock" />}
      {typeof shortcut?.publishChecked === "function" && typeof shortcut.clear === "function" && <Control key={`shortcut-${props.generation}`} {...props} bridge={shortcut} destination="shortcut" />}
    </>
  );
}

function Control({ generation, sample, refresh, bridge, destination }: Props & { bridge: LockBridge; destination: "lock" | "shortcut" }) {
  const navigation = useNavigation();
  const t = useT();
  const { colors } = useTheme();
  const [state, setState] = useState<"off" | "pending" | "active" | "denied">("off");
  const enabled = state === "active" || state === "pending";
  const feed = useRef<ReturnType<typeof createLockFeed> | null>(null);
  const [visit, setVisit] = useState(0);
  const epoch = useRef(0);
  useLayoutEffect(() => {
    const here = () => {
      const owner = getAuthSessionSnapshot();
      return !!owner.token && owner.generation === generation && navigation.isFocused();
    };
    const instance = createLockFeed(bridge, () => here() && AppState.currentState === "active", setState, destination,
      () => destination === "lock" && here() && AppState.currentState !== "active");
    feed.current = instance;
    instance.stop();
    const off = navigation.addListener("blur", () => {
      setVisit(++epoch.current);
      instance.stop("screen left");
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
        const options = { token, signal, cache: "no-store", redirect: "error", expectedStatus: 200, localInDev: true,
          skipAuthRefresh: true, headers: { "Cache-Control": "no-store" } } as const;
        let cut = false;
        // undefined: nothing could be read now. No connection, or the sign-in token ran out while the phone was locked; it is
        // renewed when the app is in front again. Every other error is an answer and ends the display.
        const part = <T,>(path: string, more = {}) => apiFetch<T>(path, { ...options, ...more }).catch((error: unknown) => {
          if (error instanceof ApiError && (error.status === 0 || error.status === 401)) return undefined;
          throw error;
        });
        const [metrics, runs, approvals] = await Promise.all([
          part<HealthData>("/dashboard/health"),
          part<{ runs: unknown[] }>("/dashboard/runs?limit=1&offset=0"),
          part<unknown[]>("/approvals?status=PENDING", { onResponseHeaders: (headers: { get(name: string): string | null }) => { cut = listCut(headers); } }),
        ]);
        // An answer that is not usable counts also when another part got none.
        const unusable = (count: unknown) => boundPendingCount(count, [], 0, false) === null;
        if ((metrics !== undefined && (unusable(metrics?.activeRuns) || unusable(metrics?.pendingApprovals))) ||
            (runs !== undefined && !Array.isArray(runs?.runs)) ||
            (approvals !== undefined && boundPendingCount(0, approvals, Date.now(), cut) === null)) throw new Error("Status unavailable");
        if (!metrics || !runs || !approvals) return null;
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
    return () => { if (subscription) subscription.remove(); off(); feed.current = null; instance.stop("control gone"); };
  }, [generation, bridge, navigation, destination]);

  useEffect(() => {
    // The lock screen keeps its numbers when the app leaves the front; the background reads renew or end them.
    if (sample === undefined && destination === "lock") return;
    if (feed.current && !feed.current.update(sample ?? null, Date.now(), t("dashboard.kpiActiveRuns"), t("dashboard.pendingApprovals"))) {
      setState(previous => previous === "denied" ? previous : "off");
    }
  }, [sample, t, destination]);

  const unavailable = !sample || "unanswered" in sample || (destination === "lock" && !sample.active && !sample.pending);
  const label = t(destination === "shortcut" ? "dashboard.shortcutStatus" : "dashboard.lockStatus");
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 10 }}>
      <Text style={{ flex: 1, color: colors.textPrimary }}>{label}
        {state === "denied" && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{` · ${t(destination === "shortcut" ? "dashboard.shortcutUnavailable" : "dashboard.lockUnavailable")}`}</Text>}
        {state === "pending" && ` · ${t("common.loading")}`}
      </Text>
      <Switch accessibilityLabel={label} value={enabled} disabled={!enabled && unavailable} onValueChange={next => {
        if (!feed.current || epoch.current !== visit || next === enabled || (next && unavailable)) return;
        setVisit(++epoch.current);
        if (!next) { feed.current.stop("switched off"); setState("off"); }
        else if (feed.current.enable(Date.now())) {
          setState("pending");
          refresh();
        }
      }} />
    </View>
  );
}
