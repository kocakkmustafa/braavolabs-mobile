/**
 * Plans / In-App Purchase screen — THE FORGE redesign.
 *
 * Reads subscription offerings directly from StoreKit (iOS) / Play
 * Billing (Android) via lib/iap.ts, renders a tier list, and handles
 * purchase + restore flows. Apple / Google take their commission as
 * part of the store flow; the backend verifies receipts before
 * flipping the plan so a jailbroken device can't bypass payment.
 *
 * When IAP is UNAVAILABLE (Expo Go, simulator with no signed-in
 * store account, or the build is missing native modules) we render
 * an empty state pointing at the web dashboard so the user has a
 * fallback path to manage their plan.
 */

import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useAppStore } from "../../lib/store";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import {
  ensureIapReady,
  listOfferings,
  purchasePackage,
  restorePurchases,
  type OfferingPackage,
  type IapStatus,
} from "../../lib/iap";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { Skeleton } from "../../components/Skeleton";
import { colors, gradients, radii } from "../../lib/theme";
import { useT, formatDate } from "../../lib/i18n";

// ─── Tier feature bullet ─────────────────────────────────────────────────────
function FeatureBullet({ label }: { label: string }) {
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
          backgroundColor: colors.cobaltGlow,
          marginTop: 5,
          shadowColor: colors.cobaltGlow,
          shadowOpacity: 0.7,
          shadowRadius: 5,
          shadowOffset: { width: 0, height: 0 },
          elevation: 4,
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
  isRecommended,
  loading,
  onPress,
}: {
  pkg: OfferingPackage;
  isRecommended: boolean;
  loading: boolean;
  onPress: () => void;
}) {
  const t = useT();
  const periodLabel = t("plans.monthly");

  return (
    <View style={{ marginBottom: 14 }}>
      {/* Recommended badge row — sits above the card */}
      {isRecommended && (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            marginBottom: 6,
            paddingHorizontal: 4,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              borderWidth: 1,
              borderColor: "rgba(96,165,250,0.40)",
              borderRadius: radii.pill,
              paddingVertical: 3,
              paddingHorizontal: 10,
            }}
          >
            <View
              style={{
                width: 5,
                height: 5,
                borderRadius: 999,
                backgroundColor: colors.cyanBright,
                shadowColor: colors.cyanBright,
                shadowOpacity: 0.9,
                shadowRadius: 4,
                shadowOffset: { width: 0, height: 0 },
              }}
            />
            <Text
              style={{
                fontSize: 10,
                fontFamily: "Inter_600SemiBold",
                fontWeight: "600",
                color: colors.cyanBright,
                textTransform: "uppercase",
                letterSpacing: 0.16 * 10,
              }}
            >
              {t("plans.recommended")}
            </Text>
          </View>
        </View>
      )}

      <GlassCard
        borderColor={isRecommended ? colors.cobaltGlow : colors.glassBorder}
        style={
          isRecommended
            ? {
                shadowColor: colors.cobaltGlow,
                shadowOpacity: 0.35,
                shadowRadius: 28,
                shadowOffset: { width: 0, height: 8 },
                elevation: 12,
              }
            : undefined
        }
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
              letterSpacing: -0.3,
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
              letterSpacing: 0.08 * 11,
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
            letterSpacing: -1,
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
            {pkg.tier === "TEAM" ? t("plans.teamPeriod") : t("plans.perMonth")}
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
          variant={isRecommended ? "primary" : "ghost"}
          fullWidth
          loading={loading}
          disabled={false}
        >
          {t("plans.subscribe")}
        </Button>
      </GlassCard>
    </View>
  );
}

const PRICE_SUMMARY_TIER_ORDER = ["INDIVIDUAL", "TEAM"] as const;

/**
 * Build the optional catalog summary only from prices returned by the active
 * native store. Ambiguous or incomplete catalog rows fail closed instead of
 * falling back to a fixed amount or guessing a currency.
 */
export function authoritativePriceSummary(
  packages: OfferingPackage[],
): string | null {
  const labels = new Map<(typeof PRICE_SUMMARY_TIER_ORDER)[number], string>();

  for (const pkg of packages) {
    const tier = pkg.tier as string;
    if (tier !== "INDIVIDUAL" && tier !== "TEAM") return null;
    const priceLabel = pkg.priceLabel.trim();
    if (!priceLabel || labels.has(tier)) return null;
    labels.set(tier, priceLabel);
  }

  if (labels.size === 0) return null;
  return PRICE_SUMMARY_TIER_ORDER
    .filter((tier) => labels.has(tier))
    .map((tier) => `${tier} ${labels.get(tier)}`)
    .join(" · ");
}

// ─── Screen ───────────────────────────────────────────────────────────────────
export default function PlansScreen() {
  const t = useT();
  const token = useAppStore((s) => s.token);
  const [status, setStatus] = useState<IapStatus>("INITIALIZING");
  const [packages, setPackages] = useState<OfferingPackage[]>([]);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const platform = Platform.OS === "ios" ? "ios" : "android";
      const ready = await ensureIapReady(platform);
      if (cancelled) return;
      setStatus(ready);
      if (ready === "READY") {
        const list = await listOfferings(platform);
        if (!cancelled) setPackages(list);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onPurchase = async (pkg: OfferingPackage) => {
    if (!token) return;
    setLoadingId(pkg.identifier);
    setFeedback(null);
    try {
      const platform = Platform.OS === "ios" ? "ios" : "android";
      const result = await purchasePackage(token, platform, pkg);
      setFeedback(
        t("plans.purchaseSuccess", {
          tier: result.planTier,
          date: formatDate(result.expiresAt),
        }),
      );
    } catch (err) {
      // User-cancelled purchases are silent; anything else gets the
      // friendly i18n message — raw StoreKit/Billing error strings on
      // screen read as broken UX (and App Review screenshots them).
      const msg = err instanceof Error ? err.message : "";
      setFeedback(msg.toLowerCase().includes("cancel") ? null : t("plans.purchaseFailed"));
    } finally {
      setLoadingId(null);
    }
  };

  const onRestore = async () => {
    if (!token) return;
    setRestoring(true);
    setFeedback(null);
    try {
      const platform = Platform.OS === "ios" ? "ios" : "android";
      const result = await restorePurchases(token, platform);
      setFeedback(
        result === "ACTIVE_CANONICAL"
          ? t("plans.restoredOk")
          : result === "MANUAL_REVIEW"
            ? t("plans.restoredManualReview")
            : t("plans.restoredNone"),
      );
    } finally {
      setRestoring(false);
    }
  };

  // Team is the collaborative catalog option; fall back to the first store item.
  const recommendedId =
    packages.find((p) => p.tier === "TEAM")?.identifier ??
    packages[0]?.identifier;
  const priceSummary =
    status === "READY" ? authoritativePriceSummary(packages) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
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
        {status === "INITIALIZING" && (
          <View style={{ gap: 14 }}>
            <Skeleton height={160} radius={radii.lg} />
            <Skeleton height={160} radius={radii.lg} />
          </View>
        )}

        {/* ── IAP unavailable ─────────────────────────────────────── */}
        {status === "UNAVAILABLE" && (
          <GlassCard
            borderColor="rgba(255,122,26,0.35)"
            tint="rgba(255,122,26,0.06)"
          >
            {/* Ember icon */}
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                backgroundColor: "rgba(255,122,26,0.12)",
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
              {t("plans.unavailableTitle")}
            </Text>
            <Text
              style={{
                fontSize: 13,
                fontFamily: "Inter_400Regular",
                color: colors.textSecondary,
                lineHeight: 20,
                marginBottom: 16,
              }}
            >
              {t("plans.unavailableDesc")}
            </Text>
            <Button
              variant="ghost"
              fullWidth
              onPress={() => openExternalUrl("https://app.braavolabs.com/settings?tab=billing")}
              icon="open_in_new"
            >
              {t("plans.openBilling")}
            </Button>
          </GlassCard>
        )}

        {/* ── No offerings ────────────────────────────────────────── */}
        {status === "READY" && packages.length === 0 && (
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
          </GlassCard>
        )}

        {/* ── Tier cards ──────────────────────────────────────────── */}
        {status === "READY" &&
          packages.map((pkg) => (
            <TierCard
              key={pkg.identifier}
              pkg={pkg}
              isRecommended={pkg.identifier === recommendedId}
              loading={loadingId === pkg.identifier}
              onPress={() => onPurchase(pkg)}
            />
          ))}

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
                letterSpacing: 0.14 * 10,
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
            borderColor={
              feedback.toLowerCase().includes("fail") ||
              feedback.toLowerCase().includes("error")
                ? "rgba(255,77,77,0.35)"
                : "rgba(59,130,246,0.35)"
            }
            tint={
              feedback.toLowerCase().includes("fail") ||
              feedback.toLowerCase().includes("error")
                ? "rgba(255,77,77,0.06)"
                : "rgba(59,130,246,0.06)"
            }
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
              {feedback}
            </Text>
          </GlassCard>
        )}

        {/* ── Restore purchases ───────────────────────────────────── */}
        <Pressable
          onPress={onRestore}
          disabled={restoring || status !== "READY"}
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
              color: colors.cyanBright,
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
            borderTopWidth: 1,
            borderTopColor: colors.glassBorder,
          }}
        >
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
              onPress={() => openExternalUrl("https://www.braavolabs.com/terms")}
              accessibilityRole="link"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: "Inter_600SemiBold",
                  fontWeight: "600",
                  color: colors.cyanLight,
                }}
              >
                {t("plans.eulaTerms")}
              </Text>
            </Pressable>

            <Text style={{ fontSize: 11, color: colors.textFaint }}>·</Text>

            <Pressable
              onPress={() => openExternalUrl("https://www.braavolabs.com/privacy")}
              accessibilityRole="link"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: "Inter_600SemiBold",
                  fontWeight: "600",
                  color: colors.cyanLight,
                }}
              >
                {t("plans.privacyPolicy")}
              </Text>
            </Pressable>

            <Text style={{ fontSize: 11, color: colors.textFaint }}>·</Text>

            <Pressable
              onPress={() =>
                openExternalUrl(
                  Platform.OS === "ios"
                    ? "https://apps.apple.com/account/subscriptions"
                    : "https://play.google.com/store/account/subscriptions",
                )
              }
              accessibilityRole="link"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: "Inter_600SemiBold",
                  fontWeight: "600",
                  color: colors.cyanLight,
                }}
              >
                {t("plans.manageSubscription")}
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
