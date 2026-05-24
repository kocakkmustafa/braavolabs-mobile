/**
 * Plans / In-App Purchase screen.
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
import { router } from "expo-router";
import { useAppStore } from "../../lib/store";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { ensureIapReady, listOfferings, purchasePackage, restorePurchases, type OfferingPackage, type IapStatus } from "../../lib/iap";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { colors } from "../../lib/theme";
import { useT } from "../../lib/i18n";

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
    return () => { cancelled = true; };
  }, []);

  const onPurchase = async (pkg: OfferingPackage) => {
    if (!token) return;
    setLoadingId(pkg.identifier);
    setFeedback(null);
    try {
      const platform = Platform.OS === "ios" ? "ios" : "android";
      const result = await purchasePackage(token, platform, pkg);
      setFeedback(`You're now on ${result.planTier}. Expires ${new Date(result.expiresAt).toLocaleDateString()}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("plans.purchaseFailed");
      setFeedback(msg.includes("cancel") ? null : msg);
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
      const ok = await restorePurchases(token, platform);
      setFeedback(ok ? t("plans.restoredOk") : t("plans.restoredNone"));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <View style={{ paddingTop: 56, paddingHorizontal: 20, paddingBottom: 32 }}>
        <Pressable onPress={() => router.back()} style={{ marginBottom: 16 }}>
          <Icon name="arrow-back" size={24} color={colors.textSecondary} />
        </Pressable>
        <Text style={{ fontSize: 28, fontWeight: "800", color: colors.textPrimary, marginBottom: 6 }}>
          Plans
        </Text>
        <Text style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 24 }}>
          Subscribe through the App Store / Google Play. Your plan applies to braavolabs.com automatically.
        </Text>

        {status === "INITIALIZING" && (
          <Text style={{ color: colors.textSecondary }}>{t("plans.loading")}</Text>
        )}

        {status === "UNAVAILABLE" && (
          <GlassCard>
            <Text style={{ fontSize: 16, fontWeight: "600", color: colors.textPrimary, marginBottom: 8 }}>
              {t("plans.unavailableTitle")}
            </Text>
            <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 20 }}>
              This build can't reach the App Store / Play Store — common
              causes are running in Expo Go or on a simulator without a
              signed-in store account. You can manage your plan in the
              meantime at{" "}
              <Text style={{ color: colors.cyanBright }}>braavolabs.com/billing</Text>.
            </Text>
          </GlassCard>
        )}

        {status === "READY" && packages.length === 0 && (
          <GlassCard>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              {t("plans.noOfferings")}
            </Text>
          </GlassCard>
        )}

        {status === "READY" &&
          packages.map((pkg) => (
            <View key={pkg.identifier} style={{ marginBottom: 12 }}>
              <GlassCard>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: "700", color: colors.textPrimary }}>
                      {pkg.tier} · {pkg.period === "yearly" ? t("plans.annual") : t("plans.monthly")}
                    </Text>
                    <Text style={{ fontSize: 13, color: colors.textSecondary, marginTop: 4 }}>
                      {pkg.priceLabel}
                    </Text>
                  </View>
                  <Button
                    onPress={() => onPurchase(pkg)}
                    disabled={loadingId !== null}
                  >
                    {loadingId === pkg.identifier ? "…" : t("plans.subscribe")}
                  </Button>
                </View>
              </GlassCard>
            </View>
          ))}

        <Pressable
          onPress={onRestore}
          disabled={restoring || status !== "READY"}
          style={{
            marginTop: 16,
            paddingVertical: 12,
            alignItems: "center",
            opacity: status === "READY" ? 1 : 0.5,
          }}
        >
          <Text style={{ color: colors.cyanBright, fontSize: 13, fontWeight: "600" }}>
            {restoring ? t("plans.restoring") : t("plans.restorePurchases")}
          </Text>
        </Pressable>

        {feedback && (
          <Text style={{ marginTop: 16, color: colors.textSecondary, fontSize: 13, textAlign: "center" }}>
            {feedback}
          </Text>
        )}

        {/* Apple Guideline 3.1.2 requires {t("plans.eulaTerms")} and Privacy
            Policy to be reachable from the paywall, plus the renewal +
            cancellation language below. Keep links tappable — embedding
            URLs as plain text gets the build rejected at review. */}
        <Text style={{ marginTop: 32, fontSize: 11, color: colors.textFaint, textAlign: "center", lineHeight: 16 }}>
          Subscriptions auto-renew at the displayed price each period
          unless cancelled at least 24 hours before the period ends.
          Manage or cancel anytime from your App Store / Google Play
          subscriptions.
        </Text>
        <View style={{ flexDirection: "row", justifyContent: "center", flexWrap: "wrap", marginTop: 10, gap: 6 }}>
          <Pressable onPress={() => openExternalUrl("https://braavolabs.com/terms")}>
            <Text style={{ fontSize: 11, color: colors.cyanLight, fontWeight: "600" }}>
              Terms of Use (EULA)
            </Text>
          </Pressable>
          <Text style={{ fontSize: 11, color: colors.textFaint }}>·</Text>
          <Pressable onPress={() => openExternalUrl("https://braavolabs.com/privacy")}>
            <Text style={{ fontSize: 11, color: colors.cyanLight, fontWeight: "600" }}>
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
          >
            <Text style={{ fontSize: 11, color: colors.cyanLight, fontWeight: "600" }}>
              {t("plans.manageSubscription")}
            </Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}
