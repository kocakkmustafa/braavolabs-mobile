import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

import { SUPPORTED_LOCALES, setLocale, t, type Locale } from "./i18n";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const plansScreen = readFileSync(resolve(ROOT, "app/settings/plans.tsx"), "utf8");
const i18nSource = readFileSync(resolve(ROOT, "lib/i18n.ts"), "utf8");
const DEAD_BILLING_COPY =
  /billing dashboard|faturalama panel|panel de facturación|abrechnungs-dashboard|tableau de bord de facturation|لوحة الفوترة/i;

const EXPECTED: Record<
  "tr" | "en" | "es-419" | "pt-BR" | "de" | "fr" | "ja" | "ar",
  {
    period: string;
    inference: string;
    providerCost: string;
    unavailable: string;
    restoredActive: string;
    restoredManualReview: string;
    restoredFinishPending: string;
    restoredRetryRequired: string;
    restoredAttentionRequired: string;
    restoredNone: string;
  }
> = {
"pt-BR": {
  "period": "/mês",
  "inference": "A inferência não está incluída.",
  "providerCost": "Conecte sua própria chave de IA (BYOK) ou um provedor local; os custos do provedor são por sua conta.",
  "unavailable": "Status do plano indisponível",
  "restoredActive": "Compras restauradas — seu plano está ativo.",
  "restoredManualReview": "Uma compra restaurada precisa de análise manual.",
  "restoredFinishPending": "Sua compra está ativa, mas a confirmação junto à loja está pendente. Restaure novamente para tentar outra vez.",
  "restoredRetryRequired": "Não foi possível verificar algumas compras. Tente restaurar novamente.",
  "restoredAttentionRequired": "Não foi possível restaurar uma compra. Entre em contato com o suporte para análise.",
  "restoredNone": "Nenhuma compra anterior para restaurar."
},
"ja": {
  "period": "/月",
  "inference": "推論の費用は含まれません。",
  "providerCost": "ご自身のAIキー（BYOK）またはローカルプロバイダーを接続してください。プロバイダーの費用はお客様の負担です。",
  "unavailable": "プランの状態を取得できません",
  "restoredActive": "購入を復元しました。プランは有効です。",
  "restoredManualReview": "復元した購入には手動での確認が必要です。",
  "restoredFinishPending": "購入は有効ですが、ストアへの確認処理が保留中です。再度復元してお試しください。",
  "restoredRetryRequired": "一部の購入を確認できませんでした。もう一度復元してください。",
  "restoredAttentionRequired": "購入を復元できませんでした。サポートに確認をご依頼ください。",
  "restoredNone": "復元できる過去の購入はありません。"
},

  en: {
    period: "/mo",
    inference: "Inference is not included.",
    providerCost: "Connect your own AI key (BYOK) or a local provider; you pay the provider's costs.",
    unavailable: "Plan status unavailable",
    restoredActive: "Purchases restored — your plan is active.",
    restoredManualReview: "A restored purchase needs manual review.",
    restoredFinishPending: "Your purchase is active, but store acknowledgement is pending. Restore again to retry.",
    restoredRetryRequired: "Some purchases could not be checked. Try restoring again.",
    restoredAttentionRequired: "A purchase could not be restored. Contact support for review.",
    restoredNone: "No previous purchases to restore.",
  },
  tr: {
    period: "/ay",
    inference: "Inference kullanımı dahil değildir.",
    providerCost: "Kendi yapay zekâ anahtarınızı (BYOK) ya da yerel bir sağlayıcıyı bağlayın; sağlayıcı ücretlerini siz ödersiniz.",
    unavailable: "Plan durumu kullanılamıyor",
    restoredActive: "Satın almalar geri yüklendi — planınız aktif.",
    restoredManualReview: "Geri yüklenen bir satın alma manuel inceleme gerektiriyor.",
    restoredFinishPending: "Satın alımınız aktif, ancak mağaza onayı bekliyor. Yeniden denemek için tekrar geri yükleyin.",
    restoredRetryRequired: "Bazı satın almalar doğrulanamadı. Geri yüklemeyi tekrar deneyin.",
    restoredAttentionRequired: "Bir satın alma geri yüklenemedi. İnceleme için destekle iletişime geçin.",
    restoredNone: "Geri yüklenecek önceki satın alma yok.",
  },
  "es-419": {
    period: "/mes",
    inference: "La inferencia no está incluida.",
    providerCost: "Conecta tu propia clave de IA (BYOK) o un proveedor local; los costos del proveedor corren por tu cuenta.",
    unavailable: "Estado del plan no disponible",
    restoredActive: "Compras restauradas — tu plan está activo.",
    restoredManualReview: "Una compra restaurada necesita revisión manual.",
    restoredFinishPending: "Tu compra está activa, pero falta la confirmación de la tienda. Restaura de nuevo para reintentarlo.",
    restoredRetryRequired: "No se pudieron comprobar algunas compras. Intenta restaurar de nuevo.",
    restoredAttentionRequired: "No se pudo restaurar una compra. Contacta con soporte para revisarla.",
    restoredNone: "No hay compras anteriores para restaurar.",
  },
  de: {
    period: "/Mon.",
    inference: "Inferenz ist nicht enthalten.",
    providerCost: "Verbinde deinen eigenen KI-Schlüssel (BYOK) oder einen lokalen Anbieter; die Anbieterkosten trägst du.",
    unavailable: "Planstatus nicht verfügbar",
    restoredActive: "Käufe wiederhergestellt — dein Plan ist aktiv.",
    restoredManualReview: "Ein wiederhergestellter Kauf muss manuell geprüft werden.",
    restoredFinishPending: "Dein Kauf ist aktiv, aber die Store-Bestätigung steht aus. Stelle erneut wieder her, um es nochmals zu versuchen.",
    restoredRetryRequired: "Einige Käufe konnten nicht geprüft werden. Versuche die Wiederherstellung erneut.",
    restoredAttentionRequired: "Ein Kauf konnte nicht wiederhergestellt werden. Kontaktiere den Support zur Prüfung.",
    restoredNone: "Keine früheren Käufe zur Wiederherstellung.",
  },
  fr: {
    period: "/mois",
    inference: "L'inférence n'est pas incluse.",
    providerCost: "Connectez votre propre clé d’IA (BYOK) ou un fournisseur local ; les coûts du fournisseur sont à votre charge.",
    unavailable: "Statut du forfait indisponible",
    restoredActive: "Achats restaurés — votre forfait est actif.",
    restoredManualReview: "Un achat restauré nécessite une vérification manuelle.",
    restoredFinishPending: "Votre achat est actif, mais l’accusé du store est en attente. Relancez la restauration pour réessayer.",
    restoredRetryRequired: "Certains achats n’ont pas pu être vérifiés. Relancez la restauration.",
    restoredAttentionRequired: "Un achat n’a pas pu être restauré. Contactez l’assistance pour vérification.",
    restoredNone: "Aucun achat précédent à restaurer.",
  },
  ar: {
    period: "/شهر",
    inference: "تكلفة الاستدلال غير مشمولة.",
    providerCost: "اربط مفتاح الذكاء الاصطناعي الخاص بك (BYOK) أو مزودًا محليًا؛ تكاليف المزود عليك.",
    unavailable: "حالة الخطة غير متاحة",
    restoredActive: "تمت استعادة المشتريات — خطتك مفعّلة.",
    restoredManualReview: "تحتاج عملية شراء مستعادة إلى مراجعة يدوية.",
    restoredFinishPending: "عملية الشراء نشطة، لكن إقرار المتجر ما زال معلقًا. أعد الاستعادة للمحاولة مرة أخرى.",
    restoredRetryRequired: "تعذر التحقق من بعض المشتريات. حاول الاستعادة مرة أخرى.",
    restoredAttentionRequired: "تعذرت استعادة عملية شراء. تواصل مع الدعم للمراجعة.",
    restoredNone: "لا توجد مشتريات سابقة لاستعادتها.",
  },
};

describe("localized subscription truth", () => {
  it("preserves the eight independently embedded copy fixtures while the registry expands to fourteen", () => {
    expect(SUPPORTED_LOCALES).toEqual(["tr", "en", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"]);

    for (const locale of Object.keys(EXPECTED) as Array<keyof typeof EXPECTED>) {
      setLocale(locale, { persist: false });
      expect({
        period: t("plans.perMonth"),
        inference: t("plans.inferenceNotIncluded"),
        providerCost: t("plans.byokLocalCost"),
        unavailable: t("settings.planUnavailable"),
        restoredActive: t("plans.restoredOk"),
        restoredManualReview: t("plans.restoredManualReview"),
        restoredFinishPending: t("plans.restoredFinishPending"),
        restoredRetryRequired: t("plans.restoredRetryRequired"),
        restoredAttentionRequired: t("plans.restoredAttentionRequired"),
        restoredNone: t("plans.restoredNone"),
      }).toEqual(EXPECTED[locale]);
    }
  });

  it("describes the platform store management action truthfully in every locale", () => {
    for (const locale of Object.keys(EXPECTED) as Array<keyof typeof EXPECTED>) {
      setLocale(locale, { persist: false });
      const description = t("plans.unavailableDesc");
      const action = t("plans.openBilling");

      expect(description).toContain("App Store");
      expect(action).toContain("App Store");
      expect(description).not.toBe(action);
      expect(description).not.toMatch(DEAD_BILLING_COPY);
      expect(action).not.toMatch(DEAD_BILLING_COPY);
    }

    expect(i18nSource).not.toMatch(DEAD_BILLING_COPY);
  });

  it("keeps forbidden new-sale vocabulary out of every reachable billing contract", () => {
    for (const locale of Object.keys(EXPECTED) as Array<keyof typeof EXPECTED>) {
      setLocale(locale, { persist: false });
      const billingCopy = [
        t("plans.perMonth"),
        t("plans.inferenceNotIncluded"),
        t("plans.byokLocalCost"),
        t("settings.planUnavailable"),
        t("plans.restoredOk"),
        t("plans.restoredManualReview"),
        t("plans.restoredFinishPending"),
        t("plans.restoredRetryRequired"),
        t("plans.restoredAttentionRequired"),
        t("plans.restoredNone"),
      ].join(" ");
      expect(billingCopy).not.toMatch(/\b(?:annual|free|trial|creator|pro|business)\b/i);
    }

    expect(i18nSource).not.toMatch(/"plans\.(?:annual|perYear|feature\d+|catalogTruth|teamPeriod)"/);
    expect(i18nSource).not.toMatch(/\$(?:19|39)\b|active seat|aktif koltuk|asiento activo|aktiver Sitz|siège actif|مقعد نشط/i);
    expect(i18nSource).not.toMatch(/"settings\.(?:planFree|trialRunsLeft)"/);
  });

  it("renders canonical plan copy only through i18n keys", () => {
    for (const key of [
      "plans.perMonth",
      "plans.inferenceNotIncluded",
      "plans.byokLocalCost",
    ]) {
      expect(plansScreen).toContain(`t("${key}")`);
    }
    expect(plansScreen).not.toContain('t("plans.catalogTruth")');
    expect(plansScreen).toContain("authoritativePriceSummary(packages)");
    expect(plansScreen).toContain("pkg.priceLabel");
    expect(plansScreen).not.toMatch(/\$(?:19|39)\b/);
    expect(plansScreen).not.toMatch(/Individual \$19|Inference is not included|active seat \/ month|TEAM|teamPeriod/);
    expect(plansScreen).not.toContain('t("plans.annual")');
  });

  it("keeps coexisting active, manual-review, finish-pending, retry, attention and no-active messages distinct in every locale", () => {
    for (const locale of Object.keys(EXPECTED) as Array<keyof typeof EXPECTED>) {
      setLocale(locale, { persist: false });
      const messages = [
        t("plans.restoredOk"),
        t("plans.restoredManualReview"),
        t("plans.restoredFinishPending"),
        t("plans.restoredRetryRequired"),
        t("plans.restoredAttentionRequired"),
        t("plans.restoredNone"),
      ];
      expect(new Set(messages).size).toBe(6);
      expect(messages).toEqual([
        EXPECTED[locale].restoredActive,
        EXPECTED[locale].restoredManualReview,
        EXPECTED[locale].restoredFinishPending,
        EXPECTED[locale].restoredRetryRequired,
        EXPECTED[locale].restoredAttentionRequired,
        EXPECTED[locale].restoredNone,
      ]);
      expect(messages.join(" ")).not.toMatch(/\b(?:free|trial|creator|pro|business)\b/i);
    }
  });
});
