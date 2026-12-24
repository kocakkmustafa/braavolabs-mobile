import { useEffect, useState } from "react";
import { AppState, Text } from "react-native";
import { RUN_LOCATION } from "../lib/api";
import { useT } from "../lib/i18n";
import { runPlace, runPlaceUntil } from "../lib/runPlace";
import { useTheme } from "../lib/useTheme";

/** MOB-04: where a running job is worked on, on its list row. Nothing for "unknown", an old server or an old answer. */
export function RunPlace({ run }: { run: object }) {
  return RUN_LOCATION && runPlace(run) ? <Mark run={run} /> : null;
}

function Mark({ run }: { run: object }) {
  const { colors } = useTheme();
  const t = useT();
  const [, redraw] = useState(0);
  const until = runPlaceUntil(run);
  useEffect(() => {
    const again = () => redraw(n => n + 1);
    const timer = setTimeout(again, Math.max(0, until - Date.now()));
    // A timer can sleep with the app: look at the age again when the app comes back.
    const back = AppState.addEventListener("change", state => { if (state === "active") again(); });
    return () => { clearTimeout(timer); back.remove(); };
  }, [until]);
  if (Date.now() >= until) return null;
  return (
    <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2 }}>
      {t("launch.hostLabel")}: {t(runPlace(run) === "computer" ? "launch.hostComputer" : "launch.hostServer")}
    </Text>
  );
}
