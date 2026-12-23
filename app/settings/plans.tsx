import { useTheme } from "../../lib/useTheme";
/**
 * Plans / In-App Purchase screen — redesign.
 *
 * Reads subscription offerings directly from StoreKit (iOS) / Play
 * Billing (Android) via lib/iap.ts, renders a tier list, and handles
 * purchase + restore flows. Apple / Google take their commission as
 * part of the store flow; the backend verifies receipts before
 * flipping the plan so a jailbroken device can't bypass payment.
 *
 * When IAP is UNAVAILABLE or no offering loads we render a plain
 * explanation (lib/plansView.ts decides which one) and never send
 * the user to the web: subscriptions are sold only through the iOS
 * app, so a web link would loop with the pricing page (BRA-256).
 */

import { useEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { announceCommand } from "../../lib/announceCommand";
import { LinearGradient } from "expo-linear-gradient";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import type { AuthSessionSnapshot } from "../../lib/api";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import {
  canRetryIapConnection,
  ensureIapReady,
  listOfferings,
  purchasePackage,
  restorePurchases,
  type OfferingPackage,
  type IapStatus,
  type RestoreResult,
} from "../../lib/iap";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { Skeleton } from "../../components/Skeleton";
import { radii } from "../../lib/theme";
import { useT } from "../../lib/i18n";
import { plansEmptyState } from "../../lib/plansView";
import { teamSeatsEnabled } from "../../lib/teamSeats";
import { TeamSeatsCard } from "../../components/TeamSeatsCard";

// ─── Tier feature bullet ─────────────────────────────────────────────────────
function FeatureBullet({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        marginBottom: 9,
      }}
    >
      {/* Arc-glow square dot — mirrors .tier li::before from pricing.html */}
      <View
        style={{
          width: 7,
          height: 7,
          borderRadius: 2,
          backgroundColor: colors.text2,
          marginTop: 5,
          shadowColor: colors.text2,
          shadowOpacity: 0.06,
          shadowRadius: 5,
          shadowOffset: { width: 0, height: 0 },
          elevation: 1,
        }}
      />
      <Text
        style={{
          flex: 1,
          fontSize: 13,
          color: colors.textSecondary,
          fontFamily: "Inter_400Regular",
          lineHeight: 18,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

// ─── Tier card ────────────────────────────────────────────────────────────────
function TierCard({
  pkg,
  loading,
  disabled,
  onPress,
}: {
  pkg: OfferingPackage;
  loading: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const periodLabel = t("plans.monthly");

  return (
    <View style={{ marginBottom: 14 }}>
      <GlassCard
        borderColor={colors.text2}
        style={{
          shadowColor: colors.text2,
          shadowOpacity: 0.06,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 8 },
          elevation: 1,
        }}
      >
        {/* Tier name row */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 4,
          }}
        >
          <Text
            style={{
              fontSize: 15,
              fontFamily: "SpaceGrotesk_700Bold",
              fontWeight: "700",
              color: colors.textPrimary,
              textTransform: "uppercase",
              letterSpacing: 0,
            }}
          >
            {pkg.tier}
          </Text>
          <Text
            style={{
              fontSize: 11,
              fontFamily: "Inter_400Regular",
              color: colors.textFaint,
              textTransform: "uppercase",
              letterSpacing: 0,
            }}
          >
            {periodLabel}
          </Text>
        </View>

        {/* Price */}
        <Text
          style={{
            fontSize: 36,
            fontFamily: "SpaceGrotesk_700Bold",
            fontWeight: "700",
            color: colors.textPrimary,
            letterSpacing: 0,
            marginBottom: 4,
            lineHeight: 40,
          }}
        >
          {pkg.priceLabel}
          <Text
            style={{
              fontSize: 14,
              color: colors.textSecondary,
              fontFamily: "Inter_400Regular",
              fontWeight: "400",
              letterSpacing: 0,
            }}
          >
            {" "}
            {t("plans.perMonth")}
          </Text>
        </Text>

        {/* IAP store note */}
        <Text
          style={{
            fontSize: 11,
            fontFamily: "Inter_400Regular",
            color: colors.textFaint,
            marginBottom: 16,
          }}
        >
          {Platform.OS === "ios" ? t("plans.viaAppStore") : t("plans.viaPlayStore")}
        </Text>

        {/* Subscribe CTA */}
        <Button
          onPress={onPress}
          variant="primary"
          fullWidth
          loading={loading}
          disabled={disabled}
        >
          {t("plans.subscribe")}
        </Button>
      </GlassCard>
    </View>
  );
}

const STORE_SUBSCRIPTIONS_URL =
  Platform.OS === "ios"
    ? "https://apps.apple.com/account/subscriptions"
    : "https://play.google.com/store/account/subscriptions";

/**
 * Build the optional catalog summary only from prices returned by the active
 * native store. Ambiguous or incomplete catalog rows fail closed instead of
 * falling back to a fixed amount or guessing a currency.
 */
export function authoritativePriceSummary(
  packages: OfferingPackage[],
): string | null {
  if (packages.length !== 1 || packages[0]?.tier !== "INDIVIDUAL") return null;
  const priceLabel = packages[0].priceLabel.trim();
  return priceLabel ? `INDIVIDUAL ${priceLabel}` : null;
}

type RestoreFeedbackKey =
  | "plans.restoredOk"
  | "plans.restoredManualReview"
  | "plans.restoredFinishPending"
  | "plans.restoredRetryRequired"
  | "plans.restoredAttentionRequired"
  | "plans.restoredNone";

/** Keep simultaneously true restore states visible instead of overwriting. */
export function restoreFeedbackKeys(result: RestoreResult): RestoreFeedbackKey[] {
  const keys: RestoreFeedbackKey[] = [];
  if (result.effectiveTier) keys.push("plans.restoredOk");
  if (result.manualReviewCases.length > 0) keys.push("plans.restoredManualReview");
  if (result.finishPending) keys.push("plans.restoredFinishPending");
  if (result.retryRequired) keys.push("plans.restoredRetryRequired");
  if (result.attentionRequired) keys.push("plans.restoredAttentionRequired");
  return keys.length > 0 ? keys : ["plans.restoredNone"];
}

// ─── Screen ───────────────────────────────────────────────────────────────────
type PlanFeedback = { message: string; attention: boolean };

export default function PlansScreen() {
  const { colors } = useTheme();
  const t = useT();
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const latestAttempt = useRef(0);
  const [slowCatalogue, setSlowCatalogue] = useState(false);
  const pendingCatalogue = useRef<number | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [status, setStatus] = useState<IapStatus>("INITIALIZING");
  const [packages, setPackages] = useState<OfferingPackage[]>([]);
  const [offeringsLoaded, setOfferingsLoaded] = useState(false);
  const [operationState, setOperationState] = useState<{
    owner: number;
    loadingId: string | null;
    restoring: boolean;
    feedback: PlanFeedback | null;
  }>({ owner: sessionGeneration, loadingId: null, restoring: false, feedback: null });
  // Hide the previous account's feedback in the first render, before effects.
  const { loadingId: planLoadingId, restoring, feedback } = operationState.owner === sessionGeneration
    ? operationState
    : { loadingId: null, restoring: false, feedback: null };
  // EK4-04: a seat purchase shares the one native sheet, so it holds the buttons of this screen like a plan purchase.
  const seatsShown = teamSeatsEnabled(Platform.OS);
  const [seatsBusy, setSeatsBusy] = useState(false);
  const loadingId = seatsBusy ? "team-seats" : planLoadingId;
  const navigation = useNavigation();
  const mounted = useRef(true);
  const [visit, setVisit] = useState(0);
  const latestVisit = useRef(0);
  const isCurrentVisit = () =>
    mounted.current && latestVisit.current === visit && navigation.isFocused();
  // State disables controls after React commits; this latch also covers two
  // taps in one frame and purchase/restore competing for the native sheet.
  const inFlight = useRef<AuthSessionSnapshot | null>(null);

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = navigation.addListener("blur", () => {
      // Revoke old callbacks immediately, even if focus returns before render.
      setVisit(++latestVisit.current);
    });
    return () => { mounted.current = false; unsubscribe(); };
  }, [navigation]);

  useEffect(() => {
    inFlight.current = null;
    setOperationState({ owner: sessionGeneration, loadingId: null, restoring: false, feedback: null });
  }, [sessionGeneration]);

  const beginOperation = (loadingId: string | null, restoring: boolean) => {
    const session = getAuthSessionSnapshot();
    if (!isCurrentVisit() || status !== "READY" || inFlight.current || !session.token || session.generation !== sessionGeneration) return null;
    inFlight.current = session;
    setOperationState({ owner: session.generation, loadingId, restoring, feedback: null });
    return session;
  };

  const detachedIntent = Symbol("Plans action expired");
  const checkDispatch = (session: AuthSessionSnapshot) => () => {
    if (!isCurrentVisit() || inFlight.current !== session || !isAuthSessionCurrent(session)) {
      throw detachedIntent;
    }
  };

  const finishOperation = (session: AuthSessionSnapshot, feedback: PlanFeedback | null) => {
    if (inFlight.current !== session) return;
    inFlight.current = null;
    if (!mounted.current || !isAuthSessionCurrent(session)) return;
    setOperationState({ owner: session.generation, loadingId: null, restoring: false, feedback });
    if (feedback && isCurrentVisit()) announceCommand(feedback.message);
  };

  const readOwner = useRef({ visit, sessionGeneration, muted: false });
  useEffect(() => {
    readOwner.current = { visit, sessionGeneration, muted: false };
    let cancelled = false;
    const slowReadMs = 12_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isCurrent = () => !cancelled && latestAttempt.current === connectionAttempt;
    (async () => {
      const platform = Platform.OS === "ios" ? "ios" : "android";
      if (platform === "ios") {
        // Surface management while waiting. The native connection is shared
        // with startup and may still succeed, so do not reset or duplicate it.
        timer = setTimeout(() => {
          if (isCurrent()) setStatus(previous => previous === "INITIALIZING" ? "UNAVAILABLE" : previous);
        }, slowReadMs);
      }
      const ready = await ensureIapReady(platform);
      clearTimeout(timer);
      if (!isCurrent()) return;
      // Store connection state goes live at once (Restore purchases depends on
      // it, as before). The skeleton stays until the offerings are known, so a
      // slow product list never flashes an empty-state notice (BRA-256 review).
      setCanRetry(platform === "ios" && ready === "UNAVAILABLE" && canRetryIapConnection());
      setStatus(ready);
      if (ready === "READY") {
        // A slow read is still valid until the user explicitly replaces it.
        if (platform === "ios") {
          pendingCatalogue.current = connectionAttempt;
          timer = setTimeout(() => {
            if (!isCurrent() || pendingCatalogue.current !== connectionAttempt) return;
            // Restore may finish and speak before React commits this update.
            if (inFlight.current) readOwner.current.muted = true;
            setSlowCatalogue(true);
          }, slowReadMs);
        }
        const list = await listOfferings(platform);
        clearTimeout(timer);
        if (!isCurrent()) return;
        if (inFlight.current) readOwner.current.muted = true;
        pendingCatalogue.current = null;
        setSlowCatalogue(false);
        setPackages(list);
      }
      setOfferingsLoaded(true);
    })();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [connectionAttempt]);

  const onPurchase = async (pkg: OfferingPackage) => {
    const session = beginOperation(pkg.identifier, false);
    if (!session?.token) return;
    let feedback: PlanFeedback | null = null;
    try {
      const platform = Platform.OS === "ios" ? "ios" : "android";
      const result = await purchasePackage(session.token, platform, pkg, checkDispatch(session));
      // A verified receipt and the account's current entitlement are distinct.
      // Never promise an active plan using only the receipt's product tier.
      feedback = result.effectiveTier
        ? { message: t("plans.purchaseSuccess", { tier: result.effectiveTier }), attention: false }
        : { message: t("plans.purchaseNeedsAttention"), attention: true };
    } catch (err) {
      if (err === detachedIntent) return;
      // Store cancellation stays silent. Never expose raw native errors.
      const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
      if (code !== "user-cancelled") feedback = { message: t("plans.purchaseFailed"), attention: true };
    } finally {
      finishOperation(session, feedback);
    }
  };

  const onRestore = async () => {
    const session = beginOperation(null, true);
    if (!session?.token) return;
    let feedback: PlanFeedback | null = null;
    try {
      const platform = Platform.OS === "ios" ? "ios" : "android";
      const result = await restorePurchases(session.token, platform, checkDispatch(session));
      const keys = restoreFeedbackKeys(result);
      const messages = keys.map((key) =>
        key === "plans.restoredManualReview"
          ? t(key, { count: result.manualReviewCases.length })
          : t(key),
      );
      feedback = {
        message: messages.join("\n"),
        attention: keys.some(key => key !== "plans.restoredOk" && key !== "plans.restoredNone"),
      };
    } catch (err) {
      if (err === detachedIntent) return;
      feedback = { message: t("plans.restoredRetryRequired"), attention: true };
    } finally {
      finishOperation(session, feedback);
    }
  };

  const linkAttempt = useRef<{ visit: number; sessionGeneration: number; pending: boolean } | null>(null);
  const openPlanLink = async (label: string, open: () => Promise<boolean>) => {
    const current = () => isCurrentVisit() && getAuthSessionSnapshot().generation === sessionGeneration;
    const previous = linkAttempt.current;
    if (!current() || (previous?.pending && previous.visit === visit && previous.sessionGeneration === sessionGeneration)) return;
    const attempt = { visit, sessionGeneration, pending: true };
    linkAttempt.current = attempt;
    try {
      const opened = await open();
      if (opened || !current()) return;
      Alert.alert(t(label), t("common.linkFailed"), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("common.retry"), onPress: () => {
          if (linkAttempt.current === attempt) return openPlanLink(label, open);
        } },
      ]);
    } finally {
      attempt.pending = false;
    }
  };

  const restoreDisabled = restoring || loadingId !== null || status !== "READY";
  const priceSummary =
    status === "READY" ? authoritativePriceSummary(packages) : null;
  const view = plansEmptyState({
    platform: Platform.OS === "ios" ? "ios" : "android",
    status,
    packageCount: packages.length,
    offeringsLoaded,
  });
  // Announce the action after it appears, without moving focus or speaking
  // over a restore result. A late failure may add retry after management.
  const recovery = view.kind === "load-failed"
    ? (canRetry ? "manage-retry" : "manage")
    : view.kind === "no-offerings" || (view.kind === "loading" && slowCatalogue)
      ? "retry" : null;
  const previousRecovery = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousRecovery.current;
    previousRecovery.current = recovery;
    if (!recovery || recovery === previous || readOwner.current.muted || !isCurrentVisit() || inFlight.current ||
        readOwner.current.visit !== visit || latestAttempt.current !== connectionAttempt ||
        readOwner.current.sessionGeneration !== getAuthSessionSnapshot().generation) return;
    if (recovery === "retry" || previous === "manage") {
      announceCommand([t("plans.title"), t("common.retry")].join(". "));
    } else {
      const labels = [t("plans.unavailableTitle"), t("plans.openBilling")];
      if (canRetry) labels.push(t("common.retry"));
      announceCommand(labels.join(". "));
    }
  }, [recovery, connectionAttempt]);

  const retryPlans = () => {
    if (!isCurrentVisit() || latestAttempt.current !== connectionAttempt ||
        getAuthSessionSnapshot().generation !== sessionGeneration || inFlight.current) return;
    if (slowCatalogue && pendingCatalogue.current !== connectionAttempt) return;
    setSlowCatalogue(false);
    // Consume the displayed action synchronously, even before the next render.
    latestAttempt.current++;
    if (status !== "READY") {
      setCanRetry(false);
      setStatus("INITIALIZING");
    }
    setOfferingsLoaded(false);
    setConnectionAttempt(latestAttempt.current);
  };
  const showAutoRenewLegal = !("showAutoRenewLegal" in view) || view.showAutoRenewLegal;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />

      <BackHeader title={t("plans.title")} />

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 48,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Hero / subtitle ─────────────────────────────────────── */}
        {priceSummary && (
          <Text
            style={{
              fontSize: 13,
              fontFamily: "Inter_400Regular",
              color: colors.textSecondary,
              lineHeight: 20,
              marginBottom: 24,
              marginTop: 4,
            }}
          >
            {priceSummary}
          </Text>
        )}

        {/* ── Loading skeletons ───────────────────────────────────── */}
        {view.kind === "loading" && (
          <View accessible accessibilityLabel={t("common.loading")} accessibilityState={{ busy: true }} style={{ gap: 14 }}>
            <Skeleton height={160} radius={radii.lg} />
          </View>
        )}

        {view.kind === "loading" && slowCatalogue && (
          <Button variant="ghost" fullWidth disabled={restoring || loadingId !== null} onPress={retryPlans}>
            {t("common.retry")}
          </Button>
        )}

        {/* ── IAP unavailable / iOS-only notice ───────────────────── */}
        {(view.kind === "load-failed" || view.kind === "ios-only") && (
          <GlassCard
            borderColor={colors.warning + "59"}
            tint={colors.surface}
          >
            {/* Ember icon */}
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                backgroundColor: colors.surface,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 12,
              }}
            >
              <Icon name="store" size={20} color={colors.warning} />
            </View>
            <Text
              style={{
                fontSize: 15,
                fontWeight: "600",
                fontFamily: "Inter_600SemiBold",
                color: colors.textPrimary,
                marginBottom: 6,
              }}
            >
              {t(view.titleKey)}
            </Text>
            <Text
              style={{
                fontSize: 13,
                fontFamily: "Inter_400Regular",
                color: colors.textSecondary,
                lineHeight: 20,
                marginBottom: view.showStoreLink ? 16 : 0,
              }}
            >
              {t(view.descKey)}
            </Text>
            {canRetry && view.kind === "load-failed" && (
              <Button
                variant="ghost"
                fullWidth
                onPress={retryPlans}
              >
                {t("common.retry")}
              </Button>
            )}
            {view.showStoreLink && (
              <Button
                variant="ghost"
                fullWidth
                onPress={() => openPlanLink("plans.openBilling", () => openExternalUrl(STORE_SUBSCRIPTIONS_URL))}
                icon="open_in_new"
              >
                {t("plans.openBilling")}
              </Button>
            )}
          </GlassCard>
        )}

        {/* ── No offerings ────────────────────────────────────────── */}
        {view.kind === "no-offerings" && (
          <GlassCard>
            <Text
              style={{
                fontSize: 13,
                fontFamily: "Inter_400Regular",
                color: colors.textSecondary,
                textAlign: "center",
                paddingVertical: 8,
              }}
            >
              {t("plans.noOfferings")}
            </Text>
            <Button variant="ghost" fullWidth disabled={restoring || loadingId !== null} onPress={retryPlans}>
              {t("common.retry")}
            </Button>
          </GlassCard>
        )}

        {/* ── Tier cards ──────────────────────────────────────────── */}
        {status === "READY" &&
          packages.map((pkg) => (
            <TierCard
              key={pkg.identifier}
              pkg={pkg}
              loading={loadingId === pkg.identifier}
              disabled={restoring || loadingId !== null}
              onPress={() => onPurchase(pkg)}
            />
          ))}

        {seatsShown && (
          <TeamSeatsCard
            key={sessionGeneration}
            otherOperation={restoring || planLoadingId !== null}
            onBusy={setSeatsBusy}
            isCurrentVisit={isCurrentVisit}
          />
        )}

        {/* ── Feature matrix note ─────────────────────────────────── */}
        {status === "READY" && packages.length > 0 && (
          <GlassCard style={{ marginBottom: 8 }}>
            {/* Section label */}
            <Text
              style={{
                fontSize: 10,
                fontFamily: "Inter_600SemiBold",
                fontWeight: "600",
                color: colors.textFaint,
                textTransform: "uppercase",
                letterSpacing: 0,
                marginBottom: 14,
              }}
            >
              {t("plans.whatsIncluded")}
            </Text>
            <FeatureBullet label={t("plans.inferenceNotIncluded")} />
            <FeatureBullet label={t("plans.byokLocalCost")} />
          </GlassCard>
        )}

        {/* ── Feedback / confirmation message ─────────────────────── */}
        {feedback && (
          <GlassCard
            borderColor={feedback.attention ? colors.danger + "59" : colors.selected}
            tint={feedback.attention ? colors.danger + "0F" : colors.selected}
            style={{ marginTop: 4, marginBottom: 4 }}
          >
            <Text
              style={{
                fontSize: 13,
                fontFamily: "Inter_400Regular",
                color: colors.textPrimary,
                textAlign: "center",
                lineHeight: 20,
              }}
            >
              {feedback.message}
            </Text>
          </GlassCard>
        )}

        {/* ── Restore purchases ───────────────────────────────────── */}
        <Pressable
          cssInterop={false}
          onPress={onRestore}
          disabled={restoreDisabled}
          accessibilityState={{ busy: restoring, disabled: restoreDisabled }}
          accessibilityRole="button"
          accessibilityLabel={t("plans.restorePurchases")}
          style={({ pressed }) => ({
            marginTop: 6,
            paddingVertical: 14,
            alignItems: "center",
            opacity: status === "READY" ? (pressed ? 0.6 : 1) : 0.4,
          })}
        >
          <Text
            style={{
              color: colors.text2,
              fontSize: 13,
              fontFamily: "Inter_600SemiBold",
              fontWeight: "600",
            }}
          >
            {restoring ? t("plans.restoring") : t("plans.restorePurchases")}
          </Text>
        </Pressable>

        {/* ── Legal / Apple Guideline 3.1.2 ──────────────────────────
            Subscriptions auto-renew language + tappable EULA + Privacy
            + Manage Subscription links. Embedding as plain text causes
            App Store rejection — keep all three as Pressable.           */}
        <View
          style={{
            marginTop: 24,
            paddingTop: 18,
          }}
        >
          {showAutoRenewLegal && (
            <Text
              style={{
                fontSize: 11,
                fontFamily: "Inter_400Regular",
                color: colors.textFaint,
                textAlign: "center",
                lineHeight: 17,
                marginBottom: 12,
              }}
            >
              {t("plans.autoRenewDisclaimer")}
            </Text>
          )}

          {/* Link row */}
          <View
            style={{
              flexDirection: "row",
              justifyContent: "center",
              flexWrap: "wrap",
              gap: 6,
            }}
          >
            <Pressable
              cssInterop={false}
              onPress={() => openPlanLink("plans.eulaTerms", () => openExternalUrl("https://www.braavolabs.com/terms"))}
              accessibilityRole="link"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: "Inter_600SemiBold",
                  fontWeight: "600",
                  color: colors.text2,
                }}
              >
                {t("plans.eulaTerms")}
              </Text>
            </Pressable>

            <Text style={{ fontSize: 11, color: colors.textFaint }}>·</Text>

            <Pressable
              cssInterop={false}
              onPress={() => openPlanLink("plans.privacyPolicy", () => openExternalUrl("https://www.braavolabs.com/privacy"))}
              accessibilityRole="link"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: "Inter_600SemiBold",
                  fontWeight: "600",
                  color: colors.text2,
                }}
              >
                {t("plans.privacyPolicy")}
              </Text>
            </Pressable>

            {showAutoRenewLegal && (
              <Text style={{ fontSize: 11, color: colors.textFaint }}>·</Text>
            )}

            {showAutoRenewLegal && (
              <Pressable
                cssInterop={false}
                onPress={() => openPlanLink("plans.manageSubscription", () => openExternalUrl(STORE_SUBSCRIPTIONS_URL))}
                accessibilityRole="link"
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontFamily: "Inter_600SemiBold",
                    fontWeight: "600",
                    color: colors.text2,
                  }}
                >
                  {t("plans.manageSubscription")}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
