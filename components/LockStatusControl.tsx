import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, NativeModules, Platform, Switch, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { getAuthSessionSnapshot } from "../lib/store";
import { createLockFeed, LOCK_STATUS, type LockBridge, type LockSample } from "../lib/lockStatus";

type Props = { generation: number; sample: LockSample | null; refresh(): void };

export function LockStatusControl(props: Props) {
  if (!LOCK_STATUS || Platform.OS !== "ios" || process.env.EXPO_PUBLIC_MOCK === "1") return null;
  const bridge = NativeModules.BraavoStatus as LockBridge | undefined;
  if (!bridge?.publishChecked || !bridge.clear) return null;
  return <Control key={props.generation} {...props} bridge={bridge} />;
}

function Control({ generation, sample, refresh, bridge }: Props & { bridge: LockBridge }) {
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
    }, setState);
    feed.current = instance;
    instance.stop();
    const off = navigation.addListener("blur", () => {
      setVisit(++epoch.current);
      instance.stop();
      setState("off");
    });
    return () => { off(); feed.current = null; instance.stop(); };
  }, [generation, bridge, navigation]);

  useEffect(() => {
    if (feed.current && !feed.current.update(sample, Date.now(), t("dashboard.kpiActiveRuns"), t("dashboard.pendingApprovals"))) {
      setState(previous => previous === "denied" ? previous : "off");
    }
  }, [sample, t]);

  const unavailable = !sample || (!sample.active && !sample.pending);
  const label = t("dashboard.lockStatus");
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 10 }}>
      <Text style={{ flex: 1, color: colors.textPrimary }}>{label}
        {state === "denied" && <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{` · ${t("dashboard.lockUnavailable")}`}</Text>}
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
