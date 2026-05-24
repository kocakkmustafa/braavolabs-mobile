/**
 * Minimal in-app i18n.
 *
 * The web project uses next-intl with 6 locales × 600+ keys. Mobile
 * doesn't need that scale — companion UI is read+approve, so the
 * total string surface is small. Rather than pull in a runtime
 * (i18n-js, react-i18next, expo-localization) and add 30-80KB to
 * every bundle, we ship a 30-line helper:
 *
 *   - `t("key", { name: "Alice" })` looks up the key in the active
 *     locale, falls back to English, falls back to the key itself
 *     (with the placeholders interpolated so the UI still reads
 *     sensibly during development before the key has been added).
 *   - Locale is resolved from the OS at boot via expo-localization
 *     when available, otherwise English. Users can override via
 *     Settings → Language.
 *   - RTL (Arabic) is honoured via `I18nManager.forceRTL` on the
 *     first read, with a hint to restart the app — Expo Router
 *     doesn't yet support live RTL flips mid-session.
 *
 * The bundled locales mirror the web project: en, tr, es, de, fr,
 * ar. Strings here are the subset of web keys that map to mobile's
 * "read + approve" surface plus a handful mobile-specific ones
 * (Push consent prompt, IAP screen).
 */

import { I18nManager } from "react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type Locale = "en" | "tr" | "es" | "de" | "fr" | "ar";
export const SUPPORTED_LOCALES: Locale[] = ["en", "tr", "es", "de", "fr", "ar"];

// ── Locale dictionaries (compact subset; web has the full set) ──

type Dict = Record<string, string>;

const EN: Dict = {
  // Auth
  "auth.signIn": "Sign in",
  "auth.signOut": "Sign out",
  "auth.signUp": "Create account",
  "auth.email": "Email",
  "auth.password": "Password",
  "auth.confirmPassword": "Confirm password",
  "auth.forgotPassword": "Forgot password?",
  "auth.continueWithApple": "Continue with Apple",
  "auth.continueWithGoogle": "Continue with Google",
  "auth.continueWithGithub": "Continue with GitHub",
  "auth.orDivider": "or",
  "auth.aiDisclosure": "Powered by AI · how we handle your data",
  "auth.alreadyHaveAccount": "Already have an account?",
  "auth.dontHaveAccount": "Don't have an account?",
  // Tabs
  "tab.dashboard": "Dashboard",
  "tab.companies": "Companies",
  "tab.workflows": "Workflows",
  "tab.approvals": "Approvals",
  "tab.more": "More",
  // Dashboard
  "dashboard.activeCompanies": "Active companies",
  "dashboard.runningPipelines": "Running pipelines",
  "dashboard.pendingApprovals": "Pending approvals",
  "dashboard.recentActivity": "Recent activity",
  // Approvals
  "approvals.empty": "No pending approvals",
  "approvals.approve": "Approve",
  "approvals.reject": "Reject",
  "approvals.confirmReject": "Reject this spend?",
  // Common
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.retry": "Retry",
  "common.loading": "Loading…",
  "common.error": "Something went wrong",
  // Settings
  "settings.language": "Language",
  "settings.notifications": "Notifications",
  "settings.deleteAccount": "Delete account",
  "settings.plan": "Plan",
  // Logout
  "logout.title": "Sign out",
  "logout.body": "You'll need to sign in again to monitor your AI companies.",
  // Empty workspace funnel — Mobile is read+approve, authoring lives
  // on the web. New signups get this flow on the Companies tab and
  // the Dashboard.
  "empty.workspaceTitle": "Welcome aboard",
  "empty.workspaceDesc": "Start with a subscription, then build your first AI company on the web — it's a 10-minute desktop flow with file uploads and BYOK keys that aren't great on a phone.",
  "empty.subscribe": "Choose a plan",
  "empty.openWeb": "Open web dashboard",
  "empty.alreadySubscribed": "Already subscribed — open web",
  // ── Added 2026-05-24 (new mobile UI strings) ──
  "auth.welcomeBack": "Welcome back",
  "auth.commandCenterSubtitle": "Sign in to your command center",
  "auth.createOne": "Create one",
  "dashboard.totalRuns": "Total runs",
  "dashboard.spendThisMonth": "Spend this month",
  "workflows.runs": "Runs",
  "workflows.success": "Success",
  "workflows.spend": "Spend",
  "nav.settings": "Settings",
  "nav.drafts": "Drafts",
  "nav.workflowsTitle": "AI Workflows",
  "nav.companiesTitle": "AI Companies",
  "nav.commandCenter": "Command Center",
  "nav.more": "More",
  "settings.pushEmail": "Push & email channels",
  "settings.openWeb": "Open web dashboard",
  "settings.helpSupport": "Help & support",
  "settings.eraseSubtitle": "Permanently erase your data",
  "notifications.title": "Notifications",
  "notifications.approvals": "Approvals",
  "notifications.approvalsDesc": "When the AI needs your call",
  "notifications.riskShield": "Risk Shield",
  "notifications.riskShieldDesc": "High-severity events only",
  "notifications.pipelineRuns": "Pipeline runs",
  "notifications.pipelineRunsDesc": "Start, finish, and failures",
  "notifications.drafts": "Drafts",
  "notifications.draftsDesc": "New content waiting for publish",
  "approvals.pending": "Pending",
  "approvals.approved": "Approved",
  "approvals.rejected": "Rejected",
  "workflows.pipelines": "Pipelines",
  "workflows.noPipelines": "No pipelines yet",
  "workflows.recentRuns": "Recent runs",
  "workflows.seeAll": "See all",
  "workflows.noRuns": "No runs yet",
  "workflows.notFound": "Workflow not found",
  "workflows.steps": "Steps",
  "workflows.noSteps": "No steps configured",
  "home.yourCompanies": "Your companies",
  "home.activity": "Activity",
  "home.quietDay": "Quiet day",
  "home.noActivity": "No recent activity.",
  "drafts.noDrafts": "No drafts yet",
  "companies.searchPlaceholder": "Search companies, agents, runs…",
  "companies.noMatches": "No matches",
  "companies.notFound": "Company not found",
  "companies.workflows": "Workflows",
  "more.draftsSubtitle": "AI-generated content awaiting publish",
  "more.riskSubtitle": "Cost anomalies, brand violations, loops",
  "more.analyticsSubtitle": "Spend trend, agents, tool usage",
  "more.settingsSubtitle": "Workspace, plan, billing",
  "more.risk": "Risk Shield",
  "more.analytics": "Analytics",
  "login.emailPlaceholder": "Email",
  "login.passwordPlaceholder": "Password",
  "risks.allClear": "All clear",
  "deleteAccount.confirmPlaceholder": "DELETE",
  "plans.title": "Plans",
  "plans.subtitle": "Subscribe through the App Store / Google Play. Your plan applies to braavolabs.com automatically.",
  "plans.loading": "Loading store…",
  "plans.unavailableTitle": "In-app billing not available",
  "plans.unavailableDesc": "This build can't reach the App Store / Play Store — common causes are running in Expo Go or on a simulator without a signed-in store account. You can manage your plan at braavolabs.com/billing.",
  "plans.noOfferings": "No offerings configured in App Store Connect / Play Console yet.",
  "plans.annual": "Annual",
  "plans.monthly": "Monthly",
  "plans.subscribe": "Subscribe",
  "plans.restoring": "Restoring…",
  "plans.restorePurchases": "Restore purchases",
  "plans.restoredOk": "Purchases restored — your plan is active.",
  "plans.restoredNone": "No previous purchases to restore.",
  "plans.purchaseFailed": "Purchase failed",
  "plans.eulaTerms": "Terms of Use (EULA)",
  "plans.privacyPolicy": "Privacy Policy",
  "plans.manageSubscription": "Manage subscription",
  "plans.autoRenewDisclaimer": "Subscriptions auto-renew at the displayed price each period unless cancelled at least 24 hours before the period ends. Manage or cancel anytime from your App Store / Google Play subscriptions.",
};

const TR: Dict = {
  "auth.signIn": "Giriş yap",
  "auth.signOut": "Çıkış yap",
  "auth.signUp": "Hesap oluştur",
  "auth.email": "E-posta",
  "auth.password": "Şifre",
  "auth.confirmPassword": "Şifreyi doğrula",
  "auth.forgotPassword": "Şifremi unuttum",
  "auth.continueWithApple": "Apple ile devam et",
  "auth.continueWithGoogle": "Google ile devam et",
  "auth.continueWithGithub": "GitHub ile devam et",
  "auth.orDivider": "veya",
  "auth.aiDisclosure": "Yapay zeka destekli · verilerinizi nasıl kullanıyoruz",
  "auth.alreadyHaveAccount": "Zaten hesabın var mı?",
  "auth.dontHaveAccount": "Hesabın yok mu?",
  "tab.dashboard": "Panel",
  "tab.companies": "Şirketler",
  "tab.workflows": "İş Akışları",
  "tab.approvals": "Onaylar",
  "tab.more": "Daha Fazla",
  "dashboard.activeCompanies": "Aktif şirketler",
  "dashboard.runningPipelines": "Çalışan akışlar",
  "dashboard.pendingApprovals": "Bekleyen onaylar",
  "dashboard.recentActivity": "Son aktiviteler",
  "approvals.empty": "Bekleyen onay yok",
  "approvals.approve": "Onayla",
  "approvals.reject": "Reddet",
  "approvals.confirmReject": "Bu harcama reddedilsin mi?",
  "common.cancel": "İptal",
  "common.save": "Kaydet",
  "common.retry": "Tekrar dene",
  "common.loading": "Yükleniyor…",
  "common.error": "Bir sorun oluştu",
  "settings.language": "Dil",
  "settings.notifications": "Bildirimler",
  "settings.deleteAccount": "Hesabı sil",
  "settings.plan": "Plan",
  "logout.title": "Çıkış yap",
  "logout.body": "AI şirketlerinizi izlemek için tekrar giriş yapmanız gerekecek.",
  "empty.workspaceTitle": "Hoş geldin",
  "empty.workspaceDesc": "Önce bir abonelik seç, sonra ilk AI şirketini web panelinden kur — dosya yükleme ve API anahtarı girişi telefonda zor olduğundan kurulum masaüstünde yapılıyor (~10 dk).",
  "empty.subscribe": "Plan seç",
  "empty.openWeb": "Web panelini aç",
  "empty.alreadySubscribed": "Zaten abonesin — web panelini aç",
  // ── Added 2026-05-24 (new mobile UI strings) ──
  "auth.welcomeBack": "Tekrar hoş geldin",
  "auth.commandCenterSubtitle": "Komuta merkezine giriş yap",
  "auth.createOne": "Hesap oluştur",
  "dashboard.totalRuns": "Toplam çalıştırma",
  "dashboard.spendThisMonth": "Bu ayki harcama",
  "workflows.runs": "Çalıştırma",
  "workflows.success": "Başarı",
  "workflows.spend": "Harcama",
  "nav.settings": "Ayarlar",
  "nav.drafts": "Taslaklar",
  "nav.workflowsTitle": "Yapay Zeka Akışları",
  "nav.companiesTitle": "Yapay Zeka Şirketleri",
  "nav.commandCenter": "Komuta Merkezi",
  "nav.more": "Daha Fazla",
  "settings.pushEmail": "Bildirim ve e-posta kanalları",
  "settings.openWeb": "Web panelini aç",
  "settings.helpSupport": "Yardım ve destek",
  "settings.eraseSubtitle": "Verilerinizi kalıcı olarak silin",
  "notifications.title": "Bildirimler",
  "notifications.approvals": "Onaylar",
  "notifications.approvalsDesc": "Yapay zekanın kararına ihtiyacı olduğunda",
  "notifications.riskShield": "Risk Kalkanı",
  "notifications.riskShieldDesc": "Sadece yüksek öncelikli olaylar",
  "notifications.pipelineRuns": "İş akışı çalıştırmaları",
  "notifications.pipelineRunsDesc": "Başlama, bitiş ve hata olayları",
  "notifications.drafts": "Taslaklar",
  "notifications.draftsDesc": "Yayın bekleyen yeni içerikler",
  "approvals.pending": "Bekleyen",
  "approvals.approved": "Onaylanan",
  "approvals.rejected": "Reddedilen",
  "workflows.pipelines": "İş Akışları",
  "workflows.noPipelines": "Henüz iş akışı yok",
  "workflows.recentRuns": "Son çalıştırmalar",
  "workflows.seeAll": "Tümünü gör",
  "workflows.noRuns": "Henüz çalıştırma yok",
  "workflows.notFound": "İş akışı bulunamadı",
  "workflows.steps": "Adımlar",
  "workflows.noSteps": "Yapılandırılmış adım yok",
  "home.yourCompanies": "Şirketleriniz",
  "home.activity": "Etkinlik",
  "home.quietDay": "Sakin gün",
  "home.noActivity": "Yakın zamanda etkinlik yok.",
  "drafts.noDrafts": "Henüz taslak yok",
  "companies.searchPlaceholder": "Şirket, ajan, çalıştırma ara…",
  "companies.noMatches": "Eşleşme yok",
  "companies.notFound": "Şirket bulunamadı",
  "companies.workflows": "İş Akışları",
  "more.draftsSubtitle": "Yayın bekleyen yapay zeka içerikleri",
  "more.riskSubtitle": "Maliyet sapmaları, marka ihlalleri, döngüler",
  "more.analyticsSubtitle": "Harcama eğilimi, ajanlar, araç kullanımı",
  "more.settingsSubtitle": "Çalışma alanı, plan, faturalama",
  "more.risk": "Risk Kalkanı",
  "more.analytics": "Analitik",
  "login.emailPlaceholder": "E-posta",
  "login.passwordPlaceholder": "Şifre",
  "risks.allClear": "Her şey yolunda",
  "deleteAccount.confirmPlaceholder": "SİL",
  "plans.title": "Planlar",
  "plans.subtitle": "App Store / Google Play üzerinden abone ol. Planın braavolabs.com'a otomatik uygulanır.",
  "plans.loading": "Mağaza yükleniyor…",
  "plans.unavailableTitle": "Uygulama içi ödeme kullanılamıyor",
  "plans.unavailableDesc": "Bu yapı App Store / Play Store'a bağlanamıyor — genelde Expo Go veya mağaza hesabı eklenmemiş simülatörde olur. Planını braavolabs.com/billing adresinden yönetebilirsin.",
  "plans.noOfferings": "App Store Connect / Play Console'da henüz yapılandırılmış teklif yok.",
  "plans.annual": "Yıllık",
  "plans.monthly": "Aylık",
  "plans.subscribe": "Abone ol",
  "plans.restoring": "Geri yükleniyor…",
  "plans.restorePurchases": "Satın almaları geri yükle",
  "plans.restoredOk": "Satın almalar geri yüklendi — planın aktif.",
  "plans.restoredNone": "Geri yüklenecek önceki satın alma yok.",
  "plans.purchaseFailed": "Satın alma başarısız",
  "plans.eulaTerms": "Kullanım Şartları (EULA)",
  "plans.privacyPolicy": "Gizlilik Politikası",
  "plans.manageSubscription": "Aboneliği yönet",
  "plans.autoRenewDisclaimer": "Abonelikler, dönem sonundan en az 24 saat önce iptal edilmediği sürece her dönem gösterilen fiyattan otomatik yenilenir. İstediğin zaman App Store / Google Play aboneliklerinden yönet veya iptal et.",
};

const ES: Dict = {
  "auth.signIn": "Iniciar sesión",
  "auth.signOut": "Cerrar sesión",
  "auth.signUp": "Crear cuenta",
  "auth.email": "Email",
  "auth.password": "Contraseña",
  "auth.confirmPassword": "Confirmar contraseña",
  "auth.forgotPassword": "¿Olvidaste tu contraseña?",
  "auth.continueWithApple": "Continuar con Apple",
  "auth.continueWithGoogle": "Continuar con Google",
  "auth.continueWithGithub": "Continuar con GitHub",
  "auth.orDivider": "o",
  "auth.aiDisclosure": "Impulsado por IA · cómo manejamos tus datos",
  "auth.alreadyHaveAccount": "¿Ya tienes una cuenta?",
  "auth.dontHaveAccount": "¿No tienes una cuenta?",
  "tab.dashboard": "Panel",
  "tab.companies": "Empresas",
  "tab.workflows": "Flujos",
  "tab.approvals": "Aprobaciones",
  "tab.more": "Más",
  "dashboard.activeCompanies": "Empresas activas",
  "dashboard.runningPipelines": "Pipelines en ejecución",
  "dashboard.pendingApprovals": "Aprobaciones pendientes",
  "dashboard.recentActivity": "Actividad reciente",
  "approvals.empty": "Sin aprobaciones pendientes",
  "approvals.approve": "Aprobar",
  "approvals.reject": "Rechazar",
  "approvals.confirmReject": "¿Rechazar este gasto?",
  "common.cancel": "Cancelar",
  "common.save": "Guardar",
  "common.retry": "Reintentar",
  "common.loading": "Cargando…",
  "common.error": "Algo salió mal",
  "settings.language": "Idioma",
  "settings.notifications": "Notificaciones",
  "settings.deleteAccount": "Eliminar cuenta",
  "settings.plan": "Plan",
  "logout.title": "Cerrar sesión",
  "logout.body": "Tendrás que iniciar sesión de nuevo para monitorizar tus empresas de IA.",
  "empty.workspaceTitle": "Bienvenido",
  "empty.workspaceDesc": "Empieza con una suscripción y luego crea tu primera empresa de IA desde la web — el flujo de escritorio (10 min) maneja la carga de archivos y las claves BYOK mejor que el móvil.",
  "empty.subscribe": "Elegir plan",
  "empty.openWeb": "Abrir panel web",
  "empty.alreadySubscribed": "Ya suscrito — abrir web",
  // ── Added 2026-05-24 (new mobile UI strings) ──
  "auth.welcomeBack": "Bienvenido de nuevo",
  "auth.commandCenterSubtitle": "Inicia sesión en tu centro de control",
  "auth.createOne": "Crear una cuenta",
  "dashboard.totalRuns": "Ejecuciones totales",
  "dashboard.spendThisMonth": "Gasto este mes",
  "workflows.runs": "Ejecuciones",
  "workflows.success": "Éxito",
  "workflows.spend": "Gasto",
  "nav.settings": "Ajustes",
  "nav.drafts": "Borradores",
  "nav.workflowsTitle": "Flujos de IA",
  "nav.companiesTitle": "Empresas IA",
  "nav.commandCenter": "Centro de control",
  "nav.more": "Más",
  "settings.pushEmail": "Notificaciones y correo",
  "settings.openWeb": "Abrir panel web",
  "settings.helpSupport": "Ayuda y soporte",
  "settings.eraseSubtitle": "Borrar tus datos para siempre",
  "notifications.title": "Notificaciones",
  "notifications.approvals": "Aprobaciones",
  "notifications.approvalsDesc": "Cuando la IA necesita tu decisión",
  "notifications.riskShield": "Escudo de riesgo",
  "notifications.riskShieldDesc": "Solo eventos de alta gravedad",
  "notifications.pipelineRuns": "Ejecuciones de flujo",
  "notifications.pipelineRunsDesc": "Inicio, fin y errores",
  "notifications.drafts": "Borradores",
  "notifications.draftsDesc": "Contenido nuevo pendiente",
  "approvals.pending": "Pendiente",
  "approvals.approved": "Aprobado",
  "approvals.rejected": "Rechazado",
  "workflows.pipelines": "Flujos",
  "workflows.noPipelines": "Aún no hay flujos",
  "workflows.recentRuns": "Ejecuciones recientes",
  "workflows.seeAll": "Ver todo",
  "workflows.noRuns": "Sin ejecuciones aún",
  "workflows.notFound": "Flujo no encontrado",
  "workflows.steps": "Pasos",
  "workflows.noSteps": "Sin pasos configurados",
  "home.yourCompanies": "Tus empresas",
  "home.activity": "Actividad",
  "home.quietDay": "Día tranquilo",
  "home.noActivity": "Sin actividad reciente.",
  "drafts.noDrafts": "Aún no hay borradores",
  "companies.searchPlaceholder": "Buscar empresas, agentes, ejecuciones…",
  "companies.noMatches": "Sin coincidencias",
  "companies.notFound": "Empresa no encontrada",
  "companies.workflows": "Flujos",
  "more.draftsSubtitle": "Contenido IA pendiente de publicar",
  "more.riskSubtitle": "Anomalías de costo, infracciones de marca, loops",
  "more.analyticsSubtitle": "Tendencia de gasto, agentes, uso de herramientas",
  "more.settingsSubtitle": "Espacio, plan, facturación",
  "more.risk": "Escudo de riesgo",
  "more.analytics": "Analítica",
  "login.emailPlaceholder": "Correo electrónico",
  "login.passwordPlaceholder": "Contraseña",
  "risks.allClear": "Todo despejado",
  "deleteAccount.confirmPlaceholder": "ELIMINAR",
  "plans.title": "Planes",
  "plans.subtitle": "Suscríbete a través de App Store / Google Play. Tu plan se aplica automáticamente en braavolabs.com.",
  "plans.loading": "Cargando tienda…",
  "plans.unavailableTitle": "Pago dentro de la app no disponible",
  "plans.unavailableDesc": "Esta versión no puede acceder a App Store / Play Store — generalmente ocurre en Expo Go o un simulador sin cuenta de tienda. Puedes gestionar tu plan en braavolabs.com/billing.",
  "plans.noOfferings": "Aún no hay ofertas configuradas en App Store Connect / Play Console.",
  "plans.annual": "Anual",
  "plans.monthly": "Mensual",
  "plans.subscribe": "Suscribirse",
  "plans.restoring": "Restaurando…",
  "plans.restorePurchases": "Restaurar compras",
  "plans.restoredOk": "Compras restauradas — tu plan está activo.",
  "plans.restoredNone": "No hay compras anteriores para restaurar.",
  "plans.purchaseFailed": "Compra fallida",
  "plans.eulaTerms": "Términos de uso (EULA)",
  "plans.privacyPolicy": "Política de privacidad",
  "plans.manageSubscription": "Gestionar suscripción",
  "plans.autoRenewDisclaimer": "Las suscripciones se renuevan automáticamente al precio mostrado cada período salvo que se cancelen al menos 24 horas antes del fin del período. Gestiona o cancela cuando quieras desde tus suscripciones en App Store / Google Play.",
};

const DE: Dict = {
  "auth.signIn": "Anmelden",
  "auth.signOut": "Abmelden",
  "auth.signUp": "Konto erstellen",
  "auth.email": "E-Mail",
  "auth.password": "Passwort",
  "auth.confirmPassword": "Passwort bestätigen",
  "auth.forgotPassword": "Passwort vergessen?",
  "auth.continueWithApple": "Mit Apple fortfahren",
  "auth.continueWithGoogle": "Mit Google fortfahren",
  "auth.continueWithGithub": "Mit GitHub fortfahren",
  "auth.orDivider": "oder",
  "auth.aiDisclosure": "KI-gestützt · so verwenden wir Ihre Daten",
  "auth.alreadyHaveAccount": "Schon ein Konto?",
  "auth.dontHaveAccount": "Noch kein Konto?",
  "tab.dashboard": "Übersicht",
  "tab.companies": "Unternehmen",
  "tab.workflows": "Workflows",
  "tab.approvals": "Freigaben",
  "tab.more": "Mehr",
  "dashboard.activeCompanies": "Aktive Unternehmen",
  "dashboard.runningPipelines": "Laufende Pipelines",
  "dashboard.pendingApprovals": "Offene Freigaben",
  "dashboard.recentActivity": "Letzte Aktivität",
  "approvals.empty": "Keine offenen Freigaben",
  "approvals.approve": "Freigeben",
  "approvals.reject": "Ablehnen",
  "approvals.confirmReject": "Diese Ausgabe ablehnen?",
  "common.cancel": "Abbrechen",
  "common.save": "Speichern",
  "common.retry": "Wiederholen",
  "common.loading": "Wird geladen…",
  "common.error": "Etwas ist schiefgelaufen",
  "settings.language": "Sprache",
  "settings.notifications": "Benachrichtigungen",
  "settings.deleteAccount": "Konto löschen",
  "settings.plan": "Tarif",
  "logout.title": "Abmelden",
  "logout.body": "Sie müssen sich erneut anmelden, um Ihre KI-Unternehmen zu überwachen.",
  "empty.workspaceTitle": "Willkommen",
  "empty.workspaceDesc": "Starten Sie mit einem Abo und richten Sie dann Ihr erstes KI-Unternehmen im Web-Dashboard ein — Datei-Uploads und BYOK-Schlüssel funktionieren am Desktop besser (~10 min).",
  "empty.subscribe": "Plan wählen",
  "empty.openWeb": "Web-Dashboard öffnen",
  "empty.alreadySubscribed": "Bereits abonniert — Web öffnen",
  // ── Added 2026-05-24 (new mobile UI strings) ──
  "auth.welcomeBack": "Willkommen zurück",
  "auth.commandCenterSubtitle": "Melde dich in deiner Befehlszentrale an",
  "auth.createOne": "Konto erstellen",
  "dashboard.totalRuns": "Gesamtläufe",
  "dashboard.spendThisMonth": "Ausgaben diesen Monat",
  "workflows.runs": "Läufe",
  "workflows.success": "Erfolg",
  "workflows.spend": "Ausgaben",
  "nav.settings": "Einstellungen",
  "nav.drafts": "Entwürfe",
  "nav.workflowsTitle": "KI-Workflows",
  "nav.companiesTitle": "KI-Unternehmen",
  "nav.commandCenter": "Befehlszentrale",
  "nav.more": "Mehr",
  "settings.pushEmail": "Push und E-Mail",
  "settings.openWeb": "Web-Übersicht öffnen",
  "settings.helpSupport": "Hilfe und Support",
  "settings.eraseSubtitle": "Daten dauerhaft löschen",
  "notifications.title": "Benachrichtigungen",
  "notifications.approvals": "Freigaben",
  "notifications.approvalsDesc": "Wenn die KI deine Entscheidung braucht",
  "notifications.riskShield": "Risikoschild",
  "notifications.riskShieldDesc": "Nur Vorfälle mit hoher Schwere",
  "notifications.pipelineRuns": "Pipeline-Läufe",
  "notifications.pipelineRunsDesc": "Start, Ende und Fehler",
  "notifications.drafts": "Entwürfe",
  "notifications.draftsDesc": "Neue Inhalte zur Veröffentlichung",
  "approvals.pending": "Ausstehend",
  "approvals.approved": "Genehmigt",
  "approvals.rejected": "Abgelehnt",
  "workflows.pipelines": "Pipelines",
  "workflows.noPipelines": "Noch keine Pipelines",
  "workflows.recentRuns": "Letzte Läufe",
  "workflows.seeAll": "Alle anzeigen",
  "workflows.noRuns": "Noch keine Läufe",
  "workflows.notFound": "Workflow nicht gefunden",
  "workflows.steps": "Schritte",
  "workflows.noSteps": "Keine Schritte konfiguriert",
  "home.yourCompanies": "Deine Unternehmen",
  "home.activity": "Aktivität",
  "home.quietDay": "Ruhiger Tag",
  "home.noActivity": "Keine aktuelle Aktivität.",
  "drafts.noDrafts": "Noch keine Entwürfe",
  "companies.searchPlaceholder": "Unternehmen, Agenten, Läufe suchen…",
  "companies.noMatches": "Keine Treffer",
  "companies.notFound": "Unternehmen nicht gefunden",
  "companies.workflows": "Workflows",
  "more.draftsSubtitle": "KI-Inhalte zur Veröffentlichung",
  "more.riskSubtitle": "Kostenanomalien, Marken-Verstöße, Loops",
  "more.analyticsSubtitle": "Ausgaben-Trend, Agenten, Tool-Nutzung",
  "more.settingsSubtitle": "Workspace, Plan, Abrechnung",
  "more.risk": "Risikoschild",
  "more.analytics": "Analytics",
  "login.emailPlaceholder": "E-Mail",
  "login.passwordPlaceholder": "Passwort",
  "risks.allClear": "Alles in Ordnung",
  "deleteAccount.confirmPlaceholder": "LÖSCHEN",
  "plans.title": "Pläne",
  "plans.subtitle": "Abonniere über App Store / Google Play. Dein Plan gilt automatisch auch auf braavolabs.com.",
  "plans.loading": "Store wird geladen…",
  "plans.unavailableTitle": "In-App-Kauf nicht verfügbar",
  "plans.unavailableDesc": "Dieser Build erreicht den App Store / Play Store nicht — meist in Expo Go oder im Simulator ohne Store-Account. Verwalte deinen Plan auf braavolabs.com/billing.",
  "plans.noOfferings": "Noch keine Angebote im App Store Connect / Play Console konfiguriert.",
  "plans.annual": "Jährlich",
  "plans.monthly": "Monatlich",
  "plans.subscribe": "Abonnieren",
  "plans.restoring": "Wird wiederhergestellt…",
  "plans.restorePurchases": "Käufe wiederherstellen",
  "plans.restoredOk": "Käufe wiederhergestellt — dein Plan ist aktiv.",
  "plans.restoredNone": "Keine früheren Käufe zur Wiederherstellung.",
  "plans.purchaseFailed": "Kauf fehlgeschlagen",
  "plans.eulaTerms": "Nutzungsbedingungen (EULA)",
  "plans.privacyPolicy": "Datenschutzerklärung",
  "plans.manageSubscription": "Abonnement verwalten",
  "plans.autoRenewDisclaimer": "Abonnements verlängern sich automatisch zum angezeigten Preis pro Periode, sofern nicht mindestens 24 Stunden vor Periodenende gekündigt. Verwalte oder kündige jederzeit über deine App Store / Google Play Abonnements.",
};

const FR: Dict = {
  "auth.signIn": "Se connecter",
  "auth.signOut": "Se déconnecter",
  "auth.signUp": "Créer un compte",
  "auth.email": "E-mail",
  "auth.password": "Mot de passe",
  "auth.confirmPassword": "Confirmer le mot de passe",
  "auth.forgotPassword": "Mot de passe oublié ?",
  "auth.continueWithApple": "Continuer avec Apple",
  "auth.continueWithGoogle": "Continuer avec Google",
  "auth.continueWithGithub": "Continuer avec GitHub",
  "auth.orDivider": "ou",
  "auth.aiDisclosure": "Propulsé par IA · comment nous gérons vos données",
  "auth.alreadyHaveAccount": "Vous avez déjà un compte ?",
  "auth.dontHaveAccount": "Pas encore de compte ?",
  "tab.dashboard": "Tableau de bord",
  "tab.companies": "Entreprises",
  "tab.workflows": "Workflows",
  "tab.approvals": "Approbations",
  "tab.more": "Plus",
  "dashboard.activeCompanies": "Entreprises actives",
  "dashboard.runningPipelines": "Pipelines en cours",
  "dashboard.pendingApprovals": "Approbations en attente",
  "dashboard.recentActivity": "Activité récente",
  "approvals.empty": "Aucune approbation en attente",
  "approvals.approve": "Approuver",
  "approvals.reject": "Refuser",
  "approvals.confirmReject": "Refuser cette dépense ?",
  "common.cancel": "Annuler",
  "common.save": "Enregistrer",
  "common.retry": "Réessayer",
  "common.loading": "Chargement…",
  "common.error": "Une erreur s'est produite",
  "settings.language": "Langue",
  "settings.notifications": "Notifications",
  "settings.deleteAccount": "Supprimer le compte",
  "settings.plan": "Forfait",
  "logout.title": "Se déconnecter",
  "logout.body": "Vous devrez vous reconnecter pour superviser vos entreprises d'IA.",
  "empty.workspaceTitle": "Bienvenue",
  "empty.workspaceDesc": "Commencez par un abonnement, puis configurez votre première entreprise IA depuis le web — le flux desktop (~10 min) gère mieux les uploads et les clés BYOK.",
  "empty.subscribe": "Choisir un plan",
  "empty.openWeb": "Ouvrir le panneau web",
  "empty.alreadySubscribed": "Déjà abonné — ouvrir le web",
  // ── Added 2026-05-24 (new mobile UI strings) ──
  "auth.welcomeBack": "Bon retour",
  "auth.commandCenterSubtitle": "Connectez-vous à votre centre de commande",
  "auth.createOne": "Créer un compte",
  "dashboard.totalRuns": "Exécutions totales",
  "dashboard.spendThisMonth": "Dépenses ce mois-ci",
  "workflows.runs": "Exécutions",
  "workflows.success": "Réussite",
  "workflows.spend": "Dépenses",
  "nav.settings": "Réglages",
  "nav.drafts": "Brouillons",
  "nav.workflowsTitle": "Flux d'IA",
  "nav.companiesTitle": "Entreprises IA",
  "nav.commandCenter": "Centre de commande",
  "nav.more": "Plus",
  "settings.pushEmail": "Notifications et e-mail",
  "settings.openWeb": "Ouvrir le tableau de bord web",
  "settings.helpSupport": "Aide et support",
  "settings.eraseSubtitle": "Effacer définitivement vos données",
  "notifications.title": "Notifications",
  "notifications.approvals": "Approbations",
  "notifications.approvalsDesc": "Quand l'IA a besoin de votre avis",
  "notifications.riskShield": "Bouclier de risque",
  "notifications.riskShieldDesc": "Événements à haute sévérité uniquement",
  "notifications.pipelineRuns": "Exécutions de pipeline",
  "notifications.pipelineRunsDesc": "Démarrages, fins et erreurs",
  "notifications.drafts": "Brouillons",
  "notifications.draftsDesc": "Nouveau contenu à publier",
  "approvals.pending": "En attente",
  "approvals.approved": "Approuvé",
  "approvals.rejected": "Refusé",
  "workflows.pipelines": "Pipelines",
  "workflows.noPipelines": "Aucune pipeline pour l'instant",
  "workflows.recentRuns": "Exécutions récentes",
  "workflows.seeAll": "Voir tout",
  "workflows.noRuns": "Aucune exécution pour l'instant",
  "workflows.notFound": "Workflow introuvable",
  "workflows.steps": "Étapes",
  "workflows.noSteps": "Aucune étape configurée",
  "home.yourCompanies": "Vos entreprises",
  "home.activity": "Activité",
  "home.quietDay": "Journée calme",
  "home.noActivity": "Aucune activité récente.",
  "drafts.noDrafts": "Aucun brouillon pour l'instant",
  "companies.searchPlaceholder": "Rechercher entreprises, agents, exécutions…",
  "companies.noMatches": "Aucun résultat",
  "companies.notFound": "Entreprise introuvable",
  "companies.workflows": "Workflows",
  "more.draftsSubtitle": "Contenu IA en attente de publication",
  "more.riskSubtitle": "Anomalies de coûts, violations de marque, boucles",
  "more.analyticsSubtitle": "Tendances de dépenses, agents, utilisation des outils",
  "more.settingsSubtitle": "Espace, forfait, facturation",
  "more.risk": "Bouclier de risque",
  "more.analytics": "Analyses",
  "login.emailPlaceholder": "E-mail",
  "login.passwordPlaceholder": "Mot de passe",
  "risks.allClear": "Tout est calme",
  "deleteAccount.confirmPlaceholder": "SUPPRIMER",
  "plans.title": "Forfaits",
  "plans.subtitle": "Abonnez-vous via App Store / Google Play. Votre forfait s'applique automatiquement sur braavolabs.com.",
  "plans.loading": "Chargement de la boutique…",
  "plans.unavailableTitle": "Achat intégré indisponible",
  "plans.unavailableDesc": "Cette version ne peut pas joindre App Store / Play Store — courant dans Expo Go ou un simulateur sans compte. Gérez votre forfait sur braavolabs.com/billing.",
  "plans.noOfferings": "Aucune offre configurée dans App Store Connect / Play Console.",
  "plans.annual": "Annuel",
  "plans.monthly": "Mensuel",
  "plans.subscribe": "S'abonner",
  "plans.restoring": "Restauration…",
  "plans.restorePurchases": "Restaurer les achats",
  "plans.restoredOk": "Achats restaurés — votre forfait est actif.",
  "plans.restoredNone": "Aucun achat précédent à restaurer.",
  "plans.purchaseFailed": "Achat échoué",
  "plans.eulaTerms": "Conditions d'utilisation (CLUF)",
  "plans.privacyPolicy": "Politique de confidentialité",
  "plans.manageSubscription": "Gérer l'abonnement",
  "plans.autoRenewDisclaimer": "Les abonnements se renouvellent automatiquement au prix affiché chaque période sauf annulation au moins 24 heures avant la fin. Gérez ou annulez à tout moment depuis vos abonnements App Store / Google Play.",
};

const AR: Dict = {
  "auth.signIn": "تسجيل الدخول",
  "auth.signOut": "تسجيل الخروج",
  "auth.signUp": "إنشاء حساب",
  "auth.email": "البريد الإلكتروني",
  "auth.password": "كلمة المرور",
  "auth.confirmPassword": "تأكيد كلمة المرور",
  "auth.forgotPassword": "نسيت كلمة المرور؟",
  "auth.continueWithApple": "المتابعة عبر Apple",
  "auth.continueWithGoogle": "المتابعة عبر Google",
  "auth.continueWithGithub": "المتابعة عبر GitHub",
  "auth.orDivider": "أو",
  "auth.aiDisclosure": "مدعوم بالذكاء الاصطناعي · كيف نتعامل مع بياناتك",
  "auth.alreadyHaveAccount": "هل لديك حساب بالفعل؟",
  "auth.dontHaveAccount": "ليس لديك حساب؟",
  "tab.dashboard": "اللوحة",
  "tab.companies": "الشركات",
  "tab.workflows": "سير العمل",
  "tab.approvals": "الموافقات",
  "tab.more": "المزيد",
  "dashboard.activeCompanies": "الشركات النشطة",
  "dashboard.runningPipelines": "المسارات النشطة",
  "dashboard.pendingApprovals": "الموافقات المعلقة",
  "dashboard.recentActivity": "النشاط الأخير",
  "approvals.empty": "لا توجد موافقات معلقة",
  "approvals.approve": "موافقة",
  "approvals.reject": "رفض",
  "approvals.confirmReject": "رفض هذا الإنفاق؟",
  "common.cancel": "إلغاء",
  "common.save": "حفظ",
  "common.retry": "إعادة المحاولة",
  "common.loading": "جارٍ التحميل…",
  "common.error": "حدث خطأ ما",
  "settings.language": "اللغة",
  "settings.notifications": "الإشعارات",
  "settings.deleteAccount": "حذف الحساب",
  "settings.plan": "الخطة",
  "logout.title": "تسجيل الخروج",
  "logout.body": "ستحتاج إلى تسجيل الدخول مرة أخرى لمراقبة شركات الذكاء الاصطناعي الخاصة بك.",
  "empty.workspaceTitle": "أهلاً بك",
  "empty.workspaceDesc": "ابدأ باشتراك ثم أعدّ شركتك الأولى للذكاء الاصطناعي من لوحة الويب — التدفق المكتبي (~١٠ دقائق) يتعامل مع رفع الملفات ومفاتيح BYOK بشكل أفضل من الهاتف.",
  "empty.subscribe": "اختر خطة",
  "empty.openWeb": "افتح لوحة الويب",
  "empty.alreadySubscribed": "مشترك بالفعل — افتح الويب",
  // ── Added 2026-05-24 (new mobile UI strings) ──
  "auth.welcomeBack": "أهلًا بعودتك",
  "auth.commandCenterSubtitle": "سجّل الدخول إلى مركز القيادة",
  "auth.createOne": "أنشئ حسابًا",
  "dashboard.totalRuns": "إجمالي التشغيلات",
  "dashboard.spendThisMonth": "إنفاق هذا الشهر",
  "workflows.runs": "تشغيلات",
  "workflows.success": "نجاح",
  "workflows.spend": "إنفاق",
  "nav.settings": "الإعدادات",
  "nav.drafts": "المسودات",
  "nav.workflowsTitle": "تدفقات الذكاء الاصطناعي",
  "nav.companiesTitle": "شركات الذكاء الاصطناعي",
  "nav.commandCenter": "مركز القيادة",
  "nav.more": "المزيد",
  "settings.pushEmail": "إشعارات وبريد إلكتروني",
  "settings.openWeb": "افتح لوحة الويب",
  "settings.helpSupport": "المساعدة والدعم",
  "settings.eraseSubtitle": "حذف بياناتك نهائيًا",
  "notifications.title": "الإشعارات",
  "notifications.approvals": "الموافقات",
  "notifications.approvalsDesc": "عندما يحتاج الذكاء الاصطناعي إلى قرارك",
  "notifications.riskShield": "درع المخاطر",
  "notifications.riskShieldDesc": "الأحداث ذات الخطورة العالية فقط",
  "notifications.pipelineRuns": "تشغيلات مسار العمل",
  "notifications.pipelineRunsDesc": "البدء والانتهاء والأخطاء",
  "notifications.drafts": "المسودات",
  "notifications.draftsDesc": "محتوى جديد بانتظار النشر",
  "approvals.pending": "قيد الانتظار",
  "approvals.approved": "تمت الموافقة",
  "approvals.rejected": "مرفوض",
  "workflows.pipelines": "مسارات العمل",
  "workflows.noPipelines": "لا توجد مسارات بعد",
  "workflows.recentRuns": "التشغيلات الأخيرة",
  "workflows.seeAll": "عرض الكل",
  "workflows.noRuns": "لا توجد تشغيلات بعد",
  "workflows.notFound": "لم يتم العثور على سير العمل",
  "workflows.steps": "الخطوات",
  "workflows.noSteps": "لم يتم تكوين أي خطوة",
  "home.yourCompanies": "شركاتك",
  "home.activity": "النشاط",
  "home.quietDay": "يوم هادئ",
  "home.noActivity": "لا يوجد نشاط حديث.",
  "drafts.noDrafts": "لا توجد مسودات بعد",
  "companies.searchPlaceholder": "ابحث عن الشركات والوكلاء والتشغيلات…",
  "companies.noMatches": "لا توجد نتائج",
  "companies.notFound": "لم يتم العثور على الشركة",
  "companies.workflows": "تدفقات العمل",
  "more.draftsSubtitle": "محتوى مُولَّد بانتظار النشر",
  "more.riskSubtitle": "شذوذ التكاليف وانتهاكات العلامة والحلقات",
  "more.analyticsSubtitle": "اتجاه الإنفاق والوكلاء واستخدام الأدوات",
  "more.settingsSubtitle": "مساحة العمل والخطة والفوترة",
  "more.risk": "درع المخاطر",
  "more.analytics": "التحليلات",
  "login.emailPlaceholder": "البريد الإلكتروني",
  "login.passwordPlaceholder": "كلمة المرور",
  "risks.allClear": "كل شيء على ما يرام",
  "deleteAccount.confirmPlaceholder": "حذف",
  "plans.title": "الخطط",
  "plans.subtitle": "اشترك عبر App Store / Google Play. تنطبق خطتك تلقائيًا على braavolabs.com.",
  "plans.loading": "جارٍ تحميل المتجر…",
  "plans.unavailableTitle": "الشراء داخل التطبيق غير متاح",
  "plans.unavailableDesc": "لا يستطيع هذا الإصدار الوصول إلى App Store / Play Store — يحدث عادة في Expo Go أو محاكي بدون حساب متجر. يمكنك إدارة خطتك على braavolabs.com/billing.",
  "plans.noOfferings": "لم يتم تكوين أي عرض في App Store Connect / Play Console بعد.",
  "plans.annual": "سنوي",
  "plans.monthly": "شهري",
  "plans.subscribe": "اشترك",
  "plans.restoring": "جارٍ الاسترداد…",
  "plans.restorePurchases": "استرداد المشتريات",
  "plans.restoredOk": "تم استرداد المشتريات — خطتك مفعّلة.",
  "plans.restoredNone": "لا توجد مشتريات سابقة لاستردادها.",
  "plans.purchaseFailed": "فشل الشراء",
  "plans.eulaTerms": "شروط الاستخدام (EULA)",
  "plans.privacyPolicy": "سياسة الخصوصية",
  "plans.manageSubscription": "إدارة الاشتراك",
  "plans.autoRenewDisclaimer": "تتجدد الاشتراكات تلقائيًا بالسعر المعروض كل فترة ما لم يتم الإلغاء قبل 24 ساعة على الأقل من نهاية الفترة. تحكّم في الاشتراك أو ألغه في أي وقت من اشتراكات App Store / Google Play.",
};

const DICTIONARIES: Record<Locale, Dict> = { en: EN, tr: TR, es: ES, de: DE, fr: FR, ar: AR };

// ── Active-locale state + subscribers ───────────────────────

const STORAGE_KEY = "braavolabs:locale";
let activeLocale: Locale = "en";
const subscribers = new Set<() => void>();

function notify() {
  for (const fn of subscribers) fn();
}

/**
 * Initialise the active locale from storage (highest priority) →
 * device locale → `en`. Call once at app boot, before the first
 * `t()` reads. The OS-locale path uses `expo-localization` if
 * available; the dynamic-require keeps the helper usable in
 * test/dev environments where expo-localization isn't installed.
 */
export async function initI18n(): Promise<void> {
  let stored: Locale | null = null;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw && (SUPPORTED_LOCALES as string[]).includes(raw)) {
      stored = raw as Locale;
    }
  } catch {
    /* ignore */
  }
  if (stored) {
    setLocale(stored, { persist: false });
    return;
  }

  // Best-effort OS lookup. We can't do `require("expo-localization")`
  // because Metro statically resolves require() calls at bundle time —
  // when the package isn't a dependency (the lib was designed to work
  // standalone), Metro replaces the missing module with `undefined` and
  // the call throws "Requiring unknown module" before the try/catch
  // runs. Instead, use globalThis Intl + the RN platform's native
  // NSLocale bridge through the global ExponentConstants symbol which
  // Expo Go exposes universally.
  let osLocale: string | undefined;
  try {
    const intlLocale = (Intl as { DateTimeFormat?: () => { resolvedOptions: () => { locale: string } } })
      .DateTimeFormat?.()
      .resolvedOptions().locale;
    if (intlLocale) osLocale = intlLocale.slice(0, 2).toLowerCase();
  } catch {
    /* Intl might not be available in some RN engines — fall through */
  }
  const inferred = osLocale && (SUPPORTED_LOCALES as string[]).includes(osLocale)
    ? (osLocale as Locale)
    : "en";
  setLocale(inferred, { persist: false });
}

export function getLocale(): Locale {
  return activeLocale;
}

export function setLocale(next: Locale, options: { persist?: boolean } = { persist: true }): void {
  if (!(SUPPORTED_LOCALES as string[]).includes(next)) return;
  activeLocale = next;
  if (options.persist) {
    AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
  }
  // RTL flip — only forces on first switch, the user must restart to
  // see the change because Expo Router rehydrates layout once.
  const rtl = next === "ar";
  if (I18nManager.isRTL !== rtl) {
    try {
      I18nManager.allowRTL(true);
      I18nManager.forceRTL(rtl);
    } catch {
      /* ignore */
    }
  }
  notify();
}

// ── Lookup + interpolation ──────────────────────────────────

const PLACEHOLDER_RE = /\{(\w+)\}/g;

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(PLACEHOLDER_RE, (_, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : `{${name}}`,
  );
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const active = DICTIONARIES[activeLocale];
  const fallback = DICTIONARIES.en;
  const raw = active[key] ?? fallback[key] ?? key;
  return interpolate(raw, vars);
}

// ── React hook: subscribes to locale changes ────────────────

export function useLocale(): Locale {
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    },
    () => activeLocale,
    () => "en",
  );
}

/**
 * Convenience hook returning a stable `t(key, vars)` function that
 * re-renders the consumer when the locale changes. Equivalent to
 * `useTranslations()` in next-intl.
 */
export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  // Force re-render on locale change.
  useLocale();
  return t;
}
