import { createContext, useContext, useEffect, useLayoutEffect, useState } from "react";
import { AppState, Image, Text, View } from "react-native";
import { digest, CryptoDigestAlgorithm } from "expo-crypto";
import { useNavigation } from "expo-router";
import { Svg, Rect, Circle } from "react-native-svg";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";
import { openComputerPreview, type SyntheticReview } from "../lib/computerPreview";
import { loadApprovalFrame } from "../lib/approvalFrame";
import { sameClick, type ClickView } from "../lib/computerClick";
import { APPROVAL_FRAMES } from "../lib/decisionQueueConfig";
import { api } from "../lib/api";
import { approvalPhone, useApprovalPhone } from "./ApprovalPhone";
import type { Approval } from "../lib/inboxModel";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

// No production provider. A JSON response cannot grant access.
export const ComputerReview = createContext<SyntheticReview | null>(null);
type Preview = NonNullable<ReturnType<typeof openComputerPreview>>;
const sha256 = async (bytes: Uint8Array) =>
  Array.from(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes))))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
// How often the picture is asked for: the computer can give it only after the phone opened the question.
// Often only on the screen of that click: the list shares the server's limit of the account with it.
const MISSING_MS = 2500;
const SHOWN_MS = 8000;
/** `expects`: the click the signed bytes name. A picture of anything else is not drawn, and the words
 * around it are the caller's. `onShown` says whether the picture is on the screen. */
export function ComputerPreview({ card, expects, onShown }: { card: Approval; expects?: ClickView; onShown?: (shown: boolean) => void }) {
  const harness = useContext(ComputerReview);
  const [fetched, setFetched] = useState<SyntheticReview | null>(null);
  // BIL-05: flag OFF => never fetches. The frame is read again every few
  // seconds: a null answer (revoked, decided, replaced, not yet deposited)
  // discards the image; a later success shows the new one. Card object
  // identity changes (list refresh) reload it, since a source is single use.
  const phoneSession = useApprovalPhone();
  const often = !!expects;
  useEffect(() => {
    setFetched(null);
    if (!APPROVAL_FRAMES || harness || card.status !== "PENDING") return;
    const stop = new AbortController();
    let shown = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const s = await loadApprovalFrame({
        approvalId: card.id,
        owner: getAuthSessionSnapshot,
        phone: approvalPhone.read(),
        api,
        sha256,
        signal: stop.signal,
      });
      if (stop.signal.aborted) return;
      if (!s) {
        shown = false;
        setFetched(null);
      } else if (!shown) {
        shown = true;
        setFetched(s);
      }
      timer = setTimeout(read, shown || !often ? SHOWN_MS : MISSING_MS);
    };
    read();
    return () => {
      stop.abort();
      clearTimeout(timer);
      setFetched(null);
    };
  }, [harness, card, phoneSession, often]);
  const source = harness ?? fetched;
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const [state, set] = useState<{
    source: SyntheticReview;
    card: Approval;
    preview: Preview;
  } | null>(null);
  const [loaded, setLoaded] = useState<Preview | null>(null); // the picture the system has drawn
  useLayoutEffect(() => {
    set(null);
    if (!source || !navigation.isFocused() || AppState.currentState !== "active") return;
    const preview = openComputerPreview(source, card, getAuthSessionSnapshot);
    if (!preview) return;
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false;
    const clear = () => {
      dispose();
      set(null);
    };
    const off = navigation.addListener("blur", clear);
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") clear();
    });
    const unsubscribe = useAppStore.subscribe(() => {
      if (!preview.remaining()) clear();
    });
    const signals = [source.signal, source.phone.signal];
    signals.forEach((s) => s.addEventListener("abort", clear));
    const ms = preview.remaining();
    if (!ms) clear();
    else {
      timer = setTimeout(clear, ms);
      set({ source, card, preview });
    }
    return dispose;
    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      off();
      sub.remove();
      signals.forEach((s) => s.removeEventListener("abort", clear));
    }
  }, [source, card, navigation]);
  const p =
    state &&
    state.source === source &&
    state.card === card &&
    state.preview.remaining() &&
    (!expects || sameClick(expects, state.preview)) &&
    navigation.isFocused() &&
    AppState.currentState === "active"
      ? state.preview
      : null;
  const drawn = !!p?.uri && loaded === p;
  useEffect(() => { onShown?.(drawn); }, [drawn, onShown]);
  useEffect(() => () => onShown?.(false), [onShown]);
  if (!p && expects) return null; // the caller says that it waits
  if (!p)
    return <Text style={{ color: colors.textSecondary }}>{t("drafts.previewUnavailable")}</Text>;
  return (
    <View pointerEvents="none">
      {!expects && <Text style={{ color: colors.textPrimary }}>
        {t("approvals.previewOnly")} · {p.app} #{p.windowId} · ({p.x}, {p.y})
      </Text>}
      {p.uri ? (
        <View style={{ width: expects ? "100%" : 240, aspectRatio: p.pointsWidth / p.pointsHeight }}>
          <Image
            source={{ uri: p.uri, cache: "reload" }}
            style={{ width: "100%", height: "100%" }}
            resizeMode="stretch"
            onLoad={() => setLoaded(p)}
            onError={() => setLoaded(null)}
            accessibilityIgnoresInvertColors
          />
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${p.pointsWidth} ${p.pointsHeight}`}
            style={{ position: "absolute" }}
          >
            <Circle
              cx={p.x + 0.5}
              cy={p.y + 0.5}
              r={Math.max(p.pointsWidth / 40, 3)}
              stroke="#ff4040"
              strokeWidth={Math.max(p.pointsWidth / 160, 1)}
              fill="none"
            />
          </Svg>
        </View>
      ) : (
      <Svg width={240} height={150} viewBox="0 0 16 10">
        <Rect width={16} height={10} fill="#e0e0e0" />
        <Rect width={16} height={2} fill="#202020" />
        <Rect x={9} y={6} width={6} height={3} fill="#505050" />
        <Circle
          cx={p.x + 0.5}
          cy={p.y + 0.5}
          r={0.42}
          stroke="#ff4040"
          strokeWidth={0.16}
          fill="none"
        />
      </Svg>
      )}
    </View>
  );
}
