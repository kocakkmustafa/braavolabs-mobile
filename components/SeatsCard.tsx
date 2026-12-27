import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Text, View } from "react-native";
import { announceCommand } from "../lib/announceCommand";
import { api, ApiError } from "../lib/api";
import { useT } from "../lib/i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import {
  HOLD, heldOutcomes, MAX_SEATS, parseSeatView, purchaseTeamSeats, readPaidPlan, seatChoice, TEAM_SEAT_PRODUCTS, teamSeatsEnabled,
  type SeatChoice, type SeatOutcome, type SeatView,
} from "../lib/teamSeats";
import { readSeatOffers, readStoreChains, seatStoreSupported, type SeatOffer } from "../lib/teamSeatsNative";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";

/** The build switch, for the screen that shows the card. */
export const seatsOffered = teamSeatsEnabled;

type Loaded =
  | { kind: "loading" | "hidden" | "failed" }
  | { kind: "ready"; view: SeatView; choice: SeatChoice | null; offers: SeatOffer[] };

const QUIET: SeatOutcome[] = ["done", "cancelled"];

/** EK4-04: number of Team seats, on the plans screen. The numbers are the server's, the prices the store's. */
export function SeatsCard({ otherOperation, onBusy, isCurrentVisit }: {
  otherOperation: boolean;
  onBusy: (busy: boolean) => void;
  isCurrentVisit: () => boolean;
}) {
  const { colors } = useTheme();
  const t = useT();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [seats, setSeats] = useState<number | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"buy" | "count" | null>(null);
  const [outcome, setOutcome] = useState<SeatOutcome | null>(() => heldOutcomes.get(getAuthSessionSnapshot().userId ?? "") ?? null);
  const running = useRef(false);
  const read = useRef(0);
  const mounted = useRef(true);

  /** Reads the server and the store. `count`: the server asks the store again; the view only when it got every number. */
  const load = async (count = false) => {
    const session = getAuthSessionSnapshot();
    const mine = ++read.current;
    const current = () => mounted.current && mine === read.current && isAuthSessionCurrent(session);
    let next: Loaded;
    try {
      if (!session.token || !session.userId) return null;
      const view = parseSeatView(await (count ? api.refreshTeamSeats(session.token) : api.teamSeats(session.token)));
      if (!view) next = { kind: "hidden" };
      else if (!seatStoreSupported()) next = { kind: "ready", view, choice: null, offers: [] };
      else {
        const choice = seatChoice(view, await readStoreChains(), session.userId, await readPaidPlan(session.token));
        next = { kind: "ready", view, choice, offers: choice.kind === "blocked" ? [] : await readSeatOffers(choice.products) };
      }
    } catch (error) {
      next = { kind: error instanceof ApiError && (error.status === 404 || error.status === 403) ? "hidden" : "failed" };
    }
    if (!current()) return null;
    setLoaded(next);
    return next.kind === "ready" && next.view.unread === 0 ? next.view : null;
  };

  useEffect(() => {
    mounted.current = true;
    void load();
    // Approved purchases and changes made in the App Store settings show when the person comes back.
    const state = AppState.addEventListener("change", s => { if (s === "active" && !running.current) void load(); });
    return () => { mounted.current = false; state.remove(); onBusy(false); };
  }, []);

  const release = () => {
    heldOutcomes.delete(getAuthSessionSnapshot().userId ?? "");
    setOutcome(null);
  };

  // A restore on this screen may have linked a subscription, also the one a warning is about.
  const wasOther = useRef(otherOperation);
  useEffect(() => {
    if (wasOther.current && !otherOperation) {
      const held = outcome !== null && HOLD.includes(outcome);
      const hadTeam = loaded.kind === "ready" && loaded.view.state !== "not-team";
      void load(held).then(view => { if (held && !hadTeam && view && view.state !== "not-team") release(); });
    }
    wasOther.current = otherOperation;
  }, [otherOperation]);

  const run = async (kind: "buy" | "count", work: () => Promise<void>) => {
    if (running.current || otherOperation || !isCurrentVisit()) return;
    running.current = true;
    setBusy(kind);
    onBusy(true);
    try { await work(); } finally {
      running.current = false;
      if (mounted.current) { setBusy(null); onBusy(false); }
    }
  };

  const countAgain = () => run("count", async () => {
    if (await load(true)) release();
  });

  const total = (offer: SeatOffer, wanted: number) =>
    t(offer.period === "monthly" ? "teamSeats.totalMonth" : "teamSeats.totalYear", { total: offer.totals[wanted - 1]! });
  const pick = (offer: SeatOffer, wanted: number) => {
    setSeats(wanted);
    announceCommand(`${t("teamSeats.number", { seats: wanted })}. ${total(offer, wanted)}`);
  };

  const buy = (choice: "buy" | "change", offer: SeatOffer, wanted: number) => run("buy", async () => {
    const session = getAuthSessionSnapshot();
    if (!session.token || !session.userId) return;
    // Asked on an earlier visit of this screen and answered since.
    const waiting = heldOutcomes.get(session.userId);
    if (waiting) { setOutcome(waiting); return; }
    setOutcome(null);
    const gone = Symbol("Seat purchase left");
    let result: SeatOutcome;
    try {
      ({ outcome: result } = await purchaseTeamSeats({
        token: session.token, userId: session.userId, tenantId: session.tenantId, kind: choice, productId: offer.productId, seats: wanted,
        checkDispatch: () => { if (!mounted.current || !isCurrentVisit() || !isAuthSessionCurrent(session)) throw gone; },
      }));
    } catch {
      // Left before the store was asked, or another store action was running: nothing was bought.
      return;
    }
    if (HOLD.includes(result)) heldOutcomes.set(session.userId, result);
    if (!mounted.current || !isAuthSessionCurrent(session)) return;
    setOutcome(result);
    setSeats(null);
    if (result !== "cancelled" && isCurrentVisit()) announceCommand(t(`teamSeats.outcome.${result}`));
    await load();
  });

  const held = outcome !== null && HOLD.includes(outcome);
  // What may have been paid stays named, also when the server offers no seats any more.
  if (loaded.kind === "loading" || (loaded.kind === "hidden" && !held)) return null;

  const line = (text: string, strong = false) => (
    <Text style={{ fontSize: 13, lineHeight: 20, marginBottom: 8, color: strong ? colors.textPrimary : colors.textSecondary,
      fontFamily: strong ? "Inter_600SemiBold" : "Inter_400Regular" }}>{text}</Text>
  );
  const again = (label: string, onPress: () => void) => (
    <Button variant="ghost" fullWidth loading={busy === "count"} disabled={busy !== null || otherOperation} onPress={onPress}>{label}</Button>
  );
  const frame = (children: ReactNode) => (
    <GlassCard style={{ marginBottom: 14 }}>
      <Text accessibilityRole="header" style={{ fontSize: 15, fontFamily: "SpaceGrotesk_700Bold", fontWeight: "700", color: colors.textPrimary, marginBottom: 8 }}>
        {t("teamSeats.title")}
      </Text>
      {children}
      {outcome && outcome !== "cancelled" && (
        <View style={{ marginTop: 12, borderRadius: 12, padding: 12, borderWidth: 1,
          borderColor: QUIET.includes(outcome) ? colors.selected : colors.danger + "59" }}>
          <Text style={{ fontSize: 13, lineHeight: 20, color: colors.textPrimary, fontFamily: "Inter_400Regular" }}>
            {t(`teamSeats.outcome.${outcome}`)}
          </Text>
        </View>
      )}
    </GlassCard>
  );
  if (loaded.kind !== "ready") {
    return frame(<>{line(t("teamSeats.loadFailed"))}{again(t("common.retry"), () => run("count", async () => { await load(); }))}</>);
  }

  const { view, choice, offers } = loaded;
  const team = view.state !== "not-team";
  const offer = offers.find(o => o.productId === productId) ?? offers[0];
  let sale: ReactNode = null;
  if (!choice) sale = line(t("teamSeats.needsUpdate"));
  // Not counted: the line above and "Count again" below say it.
  else if (choice.kind === "blocked") sale = choice.reason === "uncounted" ? null : line(t(`teamSeats.blocked.${choice.reason}`));
  else if (!offer || choice.min > Math.min(MAX_SEATS, offer.totals.length)) sale = line(t("teamSeats.notForSale"));
  else {
    const max = Math.min(MAX_SEATS, offer.totals.length);
    const wanted = Math.min(max, Math.max(choice.min, seats ?? choice.suggested));
    const locked = busy !== null || otherOperation || held;
    sale = (
      <>
        {offers.length > 1 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
            {TEAM_SEAT_PRODUCTS.flatMap(id => offers.filter(o => o.productId === id)).map(o => (
              <Button key={o.productId} variant="ghost" disabled={locked} onPress={() => setProductId(o.productId)}
                icon={o === offer ? "check" : undefined}
                accessibilityLabel={o === offer ? t("teamSeats.chosen", { name: t(`teamSeats.${o.period}`) }) : undefined}>
                {t(`teamSeats.${o.period}`)}
              </Button>
            ))}
          </View>
        )}
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
          <Button variant="ghost" disabled={locked || wanted <= choice.min} accessibilityLabel={t("teamSeats.fewer")} onPress={() => pick(offer, wanted - 1)}>−</Button>
          <Text style={{ fontSize: 17, color: colors.textPrimary, fontFamily: "Inter_600SemiBold" }}>
            {t("teamSeats.number", { seats: wanted })}
          </Text>
          <Button variant="ghost" disabled={locked || wanted >= max} accessibilityLabel={t("teamSeats.more")} onPress={() => pick(offer, wanted + 1)}>+</Button>
        </View>
        {line(total(offer, wanted), true)}
        {offer.tiers.map(tier => (
          <View key={tier.from}>
            {line(offer.tiers.length === 1 ? t("teamSeats.perSeat", { price: tier.price }) : t("teamSeats.perSeatFrom", { from: tier.from, price: tier.price }))}
          </View>
        ))}
        {wanted < view.members.length && line(t("teamSeats.tooFew", { members: view.members.length }))}
        {choice.kind === "change" && line(t("teamSeats.changeNote"))}
        <Button fullWidth loading={busy === "buy"} disabled={locked} onPress={() => buy(choice.kind, offer, wanted)}>
          {t(choice.kind === "buy" ? "teamSeats.buy" : "teamSeats.change")}
        </Button>
      </>
    );
  }
  return frame(
    <>
      {team && line(view.capacity === null ? t("teamSeats.unknown")
        : t("teamSeats.count", { bought: view.capacity, used: view.members.filter(m => m.seat === "active").length }), true)}
      {sale}
      {choice?.kind === "change" && <View style={{ marginTop: 8 }}>{line(t("teamSeats.fewerNote"))}</View>}
      {(team || held) && again(t("teamSeats.countAgain"), countAgain)}
    </>,
  );
}
