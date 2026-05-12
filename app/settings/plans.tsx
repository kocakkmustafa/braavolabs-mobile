/**
 * Plans / In-App Purchase screen.
 *
 * Reads RevenueCat offerings, renders a tier list, and handles purchase
 * + restore flows. Purchases route through the StoreKit / Play Billing
 * sheet so Apple/Google take their commission — that's the architecture
 * the user explicitly chose ("ödeme uygulama üzerinden yapılacak"). The
 * web side will see the upgrade through the entitlement bridge once the
 * backend verifies the receipt.
 *
 * When IAP is UNAVAILABLE (dev build / placeholder API keys) we render
 * an empty state pointing to the operator runbook in DEPLOY.md so it's
 * obvious why the screen is empty.
 */

import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { useAppStore } from "../../lib/store";
import { ensureIapReady, listOfferings, purchasePackage, restorePurchases, type OfferingPackage, type IapStatus } from "../../lib/iap";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { colors } from "../../lib/theme";

export default function PlansScreen() {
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
      const msg = err instanceof Error ? err.message : "Purchase failed";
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
      setFeedback(ok ? "Purchases restored — your plan is active." : "No previous purchases to restore.");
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
          <Text style={{ color: colors.textSecondary }}>Loading store…</Text>
        )}

        {status === "UNAVAILABLE" && (
          <GlassCard>
            <Text style={{ fontSize: 16, fontWeight: "600", color: colors.textPrimary, marginBottom: 8 }}>
              In-app billing not configured
            </Text>
            <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 20 }}>
              The RevenueCat keys haven't been wired into this build. See
              DEPLOY.md → "IAP credentials" for the operator runbook.
              Until then you can manage your plan on
              {" "}
              <Text style={{ color: colors.cyanBright }}>braavolabs.com/billing</Text>.
            </Text>
          </GlassCard>
        )}

        {status === "READY" && packages.length === 0 && (
          <GlassCard>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              No offerings configured in App Store Connect / Play Console yet.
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
                      {pkg.tier} · {pkg.period === "yearly" ? "Annual" : "Monthly"}
                    </Text>
                    <Text style={{ fontSize: 13, color: colors.textSecondary, marginTop: 4 }}>
                      {pkg.priceLabel}
                    </Text>
                  </View>
                  <Button
                    onPress={() => onPurchase(pkg)}
                    disabled={loadingId !== null}
                  >
                    {loadingId === pkg.identifier ? "…" : "Subscribe"}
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
            {restoring ? "Restoring…" : "Restore purchases"}
          </Text>
        </Pressable>

        {feedback && (
          <Text style={{ marginTop: 16, color: colors.textSecondary, fontSize: 13, textAlign: "center" }}>
            {feedback}
          </Text>
        )}

        <Text style={{ marginTop: 32, fontSize: 11, color: colors.textFaint, textAlign: "center", lineHeight: 16 }}>
          By subscribing you agree to braavolabs.com/terms and the App Store / Google Play
          terms. Subscriptions auto-renew unless cancelled at least 24h before the period
          end. Manage or cancel through your store account at any time.
        </Text>
      </View>
    </ScrollView>
  );
}
