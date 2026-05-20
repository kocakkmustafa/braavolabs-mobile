# Google Play Console — Submission Checklist

App: **Braavolabs** (package: `com.braavolabs.mobile`)
App ID: `4976377792492887200`
Developer: Yula Lab (ID `6869748413101138395`)
Console URL: https://play.google.com/console/u/0/developers/6869748413101138395/app/4976377792492887200/app-dashboard

> Otomatik olarak yapılan: app oluşturma, gizlilik politikası URL, reklamlar = "no ads".
> Aşağıdakileri Chrome MCP'nin synthetic click'leri Play Console'un Angular event handler'larıyla
> uyuşmadığı için elle hızlıca tamamla. Her bölümün exact cevabı altta.

---

## ✅ Yapıldı (otomasyon)

- [x] App oluşturma — Braavolabs, com.braavolabs.mobile, Free, App (game değil)
- [x] **Privacy Policy URL**: `https://braavolabs.com/legal/privacy` (kaydedildi)
- [x] **Ads declaration**: "Hayır, uygulamam reklam içermiyor" (kaydedildi)

---

## ⏳ Yapılacak — App Content > App Access

URL: `/app-content/testing-credentials`

1. "Uygulamamdaki işlevlerin tümü veya bazıları kısıtlanmıştır" seç
2. "**+ Talimat ekleyin**" tıkla
3. Form aç:
   - **Adı (Name)**: `App Reviewer Account`
   - **Kullanıcı adı (Username)**: `appreview@braavolabs.com`
   - **Şifre (Password)**: `BraavoReview!2026`
   - **Notlar (Notes)**:
     ```
     Sign in with email/password (Sign in with Apple/Google/GitHub also work).
     What to try:
     1. Tap "Companies" → 3 sample AI companies are listed
     2. Tap "Approvals" → 2 pending spend approvals
     3. Tap "Workflows" → 5 completed runs with full step traces
     The demo account is pre-provisioned as Pro (BYPASS_BILLING=true server-side).
     For push notification testing trigger an approval from
     https://braavolabs.com (same account).
     Questions: yula@yulalab.com
     ```
4. "Android'in kimlik bilgilerini test için kullanmasına izin verin" (checkbox) — **işaretle**
5. **Kaydet**

---

## ⏳ Yapılacak — App Content > Ads (zaten yapıldı, doğrulayın)

Beklenen: "Hayır, uygulamam reklam içermiyor" seçili.

---

## ⏳ Yapılacak — App Content > Content Rating

URL: `/app-content/content-rating`

1. "Anketi başlat"
2. **E-posta**: `yula@yulalab.com`
3. **Kategori**: "Diğer (referans, eğitim, finans, vb.)" / **Other (Reference/Education/Finance/etc.)**
4. Anket soruları (B2B SaaS için tümü NO/NONE):
   - Şiddet? **Hayır**
   - Cinsel içerik? **Hayır**
   - Profanite/dil? **Hayır**
   - Korku/dehşet? **Hayır**
   - Kumar? **Hayır**
   - Kullanıcılar arası mesajlaşma? **Hayır**
   - Kullanıcı tarafından oluşturulan içerik paylaşımı? **Hayır**
   - Konum paylaşımı? **Hayır**
   - Kişisel bilgi toplama (genel kabul)? **Evet** (email/name/userId)
   - Web tarama? **Hayır**
   - Dijital satın alma? **Evet** (subscriptions)
5. **Submit** → Beklenen rating: **Everyone** (3+)

---

## ⏳ Yapılacak — App Content > Target Audience and Content

URL: `/app-content/target-audience`

1. **Hedef yaş aralığı**: `18 ve üzeri` (18+)
   - Sebep: Stripe ödemesi, business araç, çocuklara yönelik DEĞİL
2. "Uygulamanız çocukların ilgisini çekebilir mi?" **Hayır**
3. "Çocuklara yönelik reklam veya monetization?" **Hayır**

---

## ⏳ Yapılacak — App Content > News App

URL: `/app-content/news-app`

- "Bu bir haber uygulaması mı?" → **Hayır**

---

## ⏳ Yapılacak — App Content > Government Apps

URL: `/app-content/government-app`

- "Resmi devlet kurumu uygulaması mı?" → **Hayır**

---

## ⏳ Yapılacak — App Content > Health Apps

URL: `/app-content/health`

- "Sağlık uygulaması mı?" → **Hayır**

---

## ⏳ Yapılacak — App Content > Generative AI

URL: `/app-content/genai` veya benzeri

- "Uygulamanız üretken AI (LLM, görüntü, ses üretimi) içeriyor mu?" → **EVET**
  - Sebep: Backend Claude (Anthropic) kullanıyor, görüntü ve metin üretiyor.
- Mitigation seçenekleri:
  - [x] **In-app feedback mechanism** — kullanıcılar uygunsuz içerik bildirebilir
  - [x] **Pre-launch testing** — internal red-teaming yapıldı
  - [x] **Content filtering** — Anthropic'in safety filtering'i (default)
- Use cases (Türkçe açıklama):
  ```
  Braavolabs, kullanıcının tanımladığı şirketler için AI ajanları çalıştırır.
  AI ajanları (Anthropic Claude) iş süreçlerini otomatize eder: içerik üretimi,
  rapor analizi, müşteri etkileşim drafting. Tüm üretken çıktılar kullanıcı onayı
  gerektirir; ajan otonom olarak yayınlama yapmaz. Üretken çıktılar yalnızca
  giriş yapmış kullanıcılara tenant-izolasyonlu olarak gösterilir.
  ```

---

## ⏳ Yapılacak — App Content > Data Safety

URL: `/app-content/data-safety`

Apple Privacy Nutrition Label'a paralel — aşağıdaki 7 data type:

| Veri tipi | Toplanır? | Linked? | Amaç | Tracking? |
|-----------|-----------|---------|------|-----------|
| Email address | **Evet** | Linked | App functionality, Account management | No |
| Name | **Evet** | Linked | Account management | No |
| User ID | **Evet** | Linked | App functionality | No |
| Device or other IDs | **Evet** | Linked | App functionality (push notifications) | No |
| Crash logs | **Evet** | NOT linked | App functionality (Sentry) | No |
| Diagnostics | **Evet** | NOT linked | App functionality (Sentry performance) | No |
| Other app performance data | **Evet** | NOT linked | App functionality | No |

**Encryption in transit**: ✅ Evet (HTTPS only)
**User can request deletion**: ✅ Evet — Settings → Delete Account (GDPR uyumlu cascade)

---

## ⏳ Yapılacak — Store Listing

URL: `/store-listings`

### App Name
`Braavolabs`

### Kısa açıklama (Short Description — max 80 char)
```
AI agents that autonomously run your companies — content, sales, operations.
```

### Tam açıklama (Full Description — max 4000 char)
```
Braavolabs is the AI operating system for entrepreneurs running multiple companies.
Define your business once and let AI agents handle the day-to-day: content
creation, customer support, sales follow-ups, operations, and reporting.

KEY FEATURES
• AI Agents — Hire pre-trained agents for content, sales, support, and ops.
  Each agent runs autonomously with full audit logs.
• Multi-Company — Manage 1 or 100 companies from a single dashboard. Each
  has isolated data, branding, and AI personality.
• Workflow Automation — String agents together into workflows that run on
  schedule, on webhook, or on demand.
• Approval Queues — Sensitive actions (publishing, spending, customer
  outreach) wait for your approval. You stay in control.
• Real-Time Notifications — Get push notifications when agents complete
  tasks or need decisions.
• Full Audit Trail — Every agent decision, tool call, and output is logged
  and searchable.

PLANS
• Creator — $19/month — For solopreneurs running a handful of AI companies
• Pro — $39/month — For agencies and founders scaling across many brands
• Business — $99/month — Team-scale autonomy with governance built in
• Annual billing — Save 20% on any plan

SECURITY & PRIVACY
• End-to-end encrypted data at rest (AES-256)
• HTTPS in transit
• Sign in with Apple, Google, GitHub, or email
• Two-factor authentication available
• Full data export and deletion (GDPR / KVKK compliant)
• Tenant isolation — your data never crosses with other users'

GENERATIVE AI DISCLOSURE
Braavolabs uses Anthropic's Claude model to power agent reasoning. All
generated content is shown to the user for review before any external
action. Agents do NOT autonomously publish, send, or spend without your
explicit approval.

Need help? Email yula@yulalab.com — we respond within 24 hours.
```

### Kategori
**Productivity** (alt kategori: Business)

### İletişim bilgileri (Contact details)
- **Email**: `support@braavolabs.com` (→ yula@yulalab.com'a forward ediliyor)
- **Phone**: (opsiyonel, boş bırakabilirsin)
- **Website**: `https://braavolabs.com`
- **Privacy Policy**: `https://braavolabs.com/legal/privacy`

### Grafik öğeler (Build sonrası)

| Öğe | Boyut | Kaynak |
|-----|-------|--------|
| App icon | 512×512 PNG | `assets/images/icon-1024.png` (1024'ten downscale) |
| Feature graphic | 1024×500 PNG | TODO oluşturulacak |
| Phone screenshots | min 2, 1080×1920+ | Build sonra eas build → device test → al |
| 7-inch tablet ss | min 1, 1200×1920 | Aynı |
| 10-inch tablet ss | min 1, 1600×2560 | Aynı |

---

## ⏳ Yapılacak — Production Track

URL: `/production`

1. **Internal testing** track'e AAB upload (eas build sonrası, otomatik EAS submit ile)
2. Internal testers grubu oluştur: `yula@yulalab.com` ekle
3. Test → Closed testing (alpha) → Open testing (beta) → Production

Sıra: Internal → 2-3 gün → Production submission.

---

## ⏳ Yapılacak — 6 Subscription (BUILD GEREKTİRİR)

URL: `/subscriptions` — *bu sayfa "Önce APK yükle" diyor*.

Internal track'e ilk AAB yüklendikten sonra şu 6 subscription oluşturulacak:

| Product ID | Display Name | Base price (USD) | Billing |
|-----------|--------------|------------------|---------|
| `com.braavolabs.creator.monthly` | Creator | $19.00 | 1 month auto-renew |
| `com.braavolabs.creator.yearly` | Creator (Annual) | $182.40 | 1 year auto-renew |
| `com.braavolabs.pro.monthly` | Pro | $39.00 | 1 month auto-renew |
| `com.braavolabs.pro.yearly` | Pro (Annual) | $374.40 | 1 year auto-renew |
| `com.braavolabs.business.monthly` | Business | $99.00 | 1 month auto-renew |
| `com.braavolabs.business.yearly` | Business (Annual) | $950.40 | 1 year auto-renew |

Yıllık fiyatlar = aylık × 12 × 0.80 (%20 indirim).

### Subscription descriptions

**Creator**: "For solopreneurs running a handful of AI companies. Includes 3 companies, 100 monthly pipeline runs, and 50K tokens/month."

**Pro**: "For agencies and founders scaling across many brands. Includes 10 companies, 500 monthly pipeline runs, 250K tokens/month, priority support."

**Business**: "Team-scale autonomy with governance built in. Includes unlimited companies, 2500 monthly pipeline runs, 1M tokens/month, dedicated success manager, SAML SSO."

---

## ⏳ Service Account (subscription verification)

Production deployment'ta `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` env var ihtiyaç olacak (StoreKit/Play Billing verify için).

1. https://play.google.com/console/u/0/developers/6869748413101138395/api-access
2. "Service Account oluştur" → Google Cloud Console'a yönlendirir
3. Cloud project = aynı (gen-lang-client-0228037146) veya yeni
4. Roles: **Service Account User**, **Android Publisher API**
5. JSON key indir → base64 encode → `.env` `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON=<base64>`
6. Play Console'a geri dön → bu service account'u "Service Accounts" listesinde "Grant Access" ile bağla → "Financial data" + "Manage orders/subscriptions" izinleri ver

---

## Tahmini süre

- App Access: 2 dk
- Content Rating: 5 dk (anket)
- Target Audience: 1 dk
- News/Gov/Health: 30 sn × 3 = 1.5 dk
- GenAI: 3 dk (use case yazımı)
- Data Safety: 8 dk (7 tip × 6 alt soru)
- Store Listing: 5 dk (description + kategori; ss build sonrası)
- Service Account: 5 dk

**Toplam ~30 dakika** — build öncesi tüm Play Console kurulumu tamamlanmış olur.

Build sonrası: AAB upload → 6 subscription create → Internal test track → Open testing.
