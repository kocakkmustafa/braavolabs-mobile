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
  Locale,
  {
    catalog: string;
    teamPeriod: string;
    inference: string;
    providerCost: string;
    unavailable: string;
    restoredActive: string;
    restoredManualReview: string;
    restoredNone: string;
  }
> = {
  en: {
    catalog: "Individual $19/month or Team $39/active seat/month.",
    teamPeriod: "/ active seat / month",
    inference: "Inference is not included.",
    providerCost: "Connect tenant-owned BYOK or a local provider; provider costs are yours.",
    unavailable: "Plan status unavailable",
    restoredActive: "Purchases restored — your plan is active.",
    restoredManualReview: "Restore found a receipt that needs manual review. Your plan was not activated.",
    restoredNone: "No previous purchases to restore.",
  },
  tr: {
    catalog: "Individual $19/ay veya Team aktif koltuk başına $39/ay.",
    teamPeriod: "/ aktif koltuk / ay",
    inference: "Inference kullanımı dahil değildir.",
    providerCost: "Tenant'a ait BYOK veya yerel sağlayıcı bağlayın; sağlayıcı maliyetleri size aittir.",
    unavailable: "Plan durumu kullanılamıyor",
    restoredActive: "Satın almalar geri yüklendi — planın aktif.",
    restoredManualReview: "Geri yükleme, manuel inceleme gereken bir makbuz buldu. Planın etkinleştirilmedi.",
    restoredNone: "Geri yüklenecek önceki satın alma yok.",
  },
  es: {
    catalog: "Individual $19/mes o Team $39/asiento activo/mes.",
    teamPeriod: "/ asiento activo / mes",
    inference: "La inferencia no está incluida.",
    providerCost: "Conecta BYOK del tenant o un proveedor local; los costes del proveedor corren por tu cuenta.",
    unavailable: "Estado del plan no disponible",
    restoredActive: "Compras restauradas — tu plan está activo.",
    restoredManualReview: "La restauración encontró un recibo que requiere revisión manual. Tu plan no se activó.",
    restoredNone: "No hay compras anteriores para restaurar.",
  },
  de: {
    catalog: "Individual $19/Monat oder Team $39/aktivem Sitz/Monat.",
    teamPeriod: "/ aktiver Sitz / Monat",
    inference: "Inferenz ist nicht enthalten.",
    providerCost: "Verbinde tenant-eigene BYOK- oder lokale Anbieter; Anbieterkosten trägst du.",
    unavailable: "Planstatus nicht verfügbar",
    restoredActive: "Käufe wiederhergestellt — dein Plan ist aktiv.",
    restoredManualReview: "Bei der Wiederherstellung wurde ein Beleg gefunden, der manuell geprüft werden muss. Dein Plan wurde nicht aktiviert.",
    restoredNone: "Keine früheren Käufe zur Wiederherstellung.",
  },
  fr: {
    catalog: "Individual $19/mois ou Team $39/siège actif/mois.",
    teamPeriod: "/ siège actif / mois",
    inference: "L'inférence n'est pas incluse.",
    providerCost: "Connectez le BYOK du tenant ou un fournisseur local ; les coûts du fournisseur sont à votre charge.",
    unavailable: "Statut du forfait indisponible",
    restoredActive: "Achats restaurés — votre forfait est actif.",
    restoredManualReview: "La restauration a trouvé un reçu nécessitant une vérification manuelle. Votre forfait n’a pas été activé.",
    restoredNone: "Aucun achat précédent à restaurer.",
  },
  ar: {
    catalog: "Individual ‏$19/شهريًا أو Team ‏$39/مقعد نشط/شهريًا.",
    teamPeriod: "/ مقعد نشط / شهر",
    inference: "تكلفة الاستدلال غير مشمولة.",
    providerCost: "اربط BYOK مملوكًا للمستأجر أو مزودًا محليًا؛ تكاليف المزود عليك.",
    unavailable: "حالة الخطة غير متاحة",
    restoredActive: "تم استرداد المشتريات — خطتك مفعّلة.",
    restoredManualReview: "عثر الاسترداد على إيصال يحتاج إلى مراجعة يدوية. لم يتم تفعيل خطتك.",
    restoredNone: "لا توجد مشتريات سابقة لاستردادها.",
  },
};

describe("localized subscription truth", () => {
  it("covers the exact six-locale catalog without a fallback locale", () => {
    expect(SUPPORTED_LOCALES).toEqual(["en", "tr", "es", "de", "fr", "ar"]);

    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      expect({
        catalog: t("plans.catalogTruth"),
        teamPeriod: t("plans.teamPeriod"),
        inference: t("plans.inferenceNotIncluded"),
        providerCost: t("plans.byokLocalCost"),
        unavailable: t("settings.planUnavailable"),
        restoredActive: t("plans.restoredOk"),
        restoredManualReview: t("plans.restoredManualReview"),
        restoredNone: t("plans.restoredNone"),
      }).toEqual(EXPECTED[locale]);
    }
  });

  it("describes the platform store management action truthfully in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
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
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const billingCopy = [
        t("plans.catalogTruth"),
        t("plans.teamPeriod"),
        t("plans.inferenceNotIncluded"),
        t("plans.byokLocalCost"),
        t("settings.planUnavailable"),
        t("plans.restoredOk"),
        t("plans.restoredManualReview"),
        t("plans.restoredNone"),
      ].join(" ");
      expect(billingCopy).not.toMatch(/\b(?:annual|free|trial|creator|pro|business)\b/i);
    }

    expect(i18nSource).not.toMatch(/"plans\.(?:annual|perYear|feature\d+)"/);
    expect(i18nSource).not.toMatch(/"settings\.(?:planFree|trialRunsLeft)"/);
  });

  it("renders canonical plan copy only through i18n keys", () => {
    for (const key of [
      "plans.teamPeriod",
      "plans.inferenceNotIncluded",
      "plans.byokLocalCost",
    ]) {
      expect(plansScreen).toContain(`t("${key}")`);
    }
    expect(plansScreen).not.toContain('t("plans.catalogTruth")');
    expect(plansScreen).toContain("authoritativePriceSummary(packages)");
    expect(plansScreen).toContain("pkg.priceLabel");
    expect(plansScreen).not.toMatch(/\$(?:19|39)\b/);
    expect(plansScreen).not.toMatch(/Individual \$19|Inference is not included|active seat \/ month/);
    expect(plansScreen).not.toContain('t("plans.annual")');
  });

  it("keeps active, manual-review and no-active restore messages distinct in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const messages = [
        t("plans.restoredOk"),
        t("plans.restoredManualReview"),
        t("plans.restoredNone"),
      ];
      expect(new Set(messages).size).toBe(3);
      expect(messages).toEqual([
        EXPECTED[locale].restoredActive,
        EXPECTED[locale].restoredManualReview,
        EXPECTED[locale].restoredNone,
      ]);
      expect(messages.join(" ")).not.toMatch(/\b(?:free|trial|creator|pro|business)\b/i);
    }
  });
});
