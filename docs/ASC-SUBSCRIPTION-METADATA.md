# App Store Connect — 6 Subscription Metadata

## ✅ Otomatik tamamlandı (iris API ile, 2026-05-21)

| Adım | Durum | Detay |
|------|-------|-------|
| **6× Localization** (en-US) | ✅ 201 | Display Name + 47-49 karakter description (Apple max 55) |
| **6× Availability** | ✅ 201 | 175 territory, `availableInNewTerritories: true` |
| **6× Price** | ✅ 201 | Creator $19/$181.99, Pro $39/$374.99, Business $99/$949.99 (USD, Apple auto-converts to other currencies) |

**Yearly fiyat sapması**: Codebase target $182.40/$374.40/$950.40 idi. Apple Tier'larda `.40` cent yok, en yakın `.99` seçildi ($181.99/$374.99/$949.99). Fark <$1/yıl, kullanıcı için fark edilmez.

## ⏳ Eksik (manuel, build sonrası 5 dk)

**App Store Review Screenshot** — Apple zorunlu. Build sonrası:
1. Mobile app'i iOS simulator (iPad Pro 12.9") veya gerçek cihazda aç
2. Settings → Plans → herhangi bir tier'a tıklayıp StoreKit paywall'ı aç
3. Screenshot al (min 640×920, max ~10MB PNG/JPG)
4. ASC'de her 6 subscription için **"Choose File"** ile aynı SS'i upload (Apple aynı SS'i tüm subscription'larda kabul ediyor)
5. State `MISSING_METADATA` → `READY_TO_SUBMIT`'e geçecek

Bu screenshot'sız Apple submission reddedilir.

---

## Yedek: manuel referans (otomasyon başarısız olursa)

URL: https://appstoreconnect.apple.com/apps/6771440905/distribution/subscription-groups/22102715

Her subscription'a tıklayıp aşağıdaki bilgileri ekle. Her field gerçek mouse click + klavye gerektiriyor.

---

## 1. Creator Monthly — `com.braavolabs.creator.monthly`

**Localization (English U.S.):**
- **Display Name**: `Creator`
- **Description**:
  ```
  For solopreneurs running a handful of AI companies. Up to 3 companies, 100 monthly pipeline runs, 50K tokens/month.
  ```

**Subscription Price:**
- Base price: **$19.00 USD** (Apple Tier — closest custom price)
- Duration: 1 month auto-renew (already set)
- Apply to: All Storefronts (US, EU, UK, TR, etc.)

**Availability:** All countries/regions except embargoed (default Apple list)

**Tax Category:** Match to parent app (auto-set)

**Review Information:**
- **Review Notes** (kopyala/yapıştır):
  ```
  Creator tier unlocks 3 AI company workspaces, 100 monthly pipeline runs,
  and 50K AI tokens/month. Test flow: sign in with appreview@braavolabs.com /
  BraavoReview!2026 (pre-provisioned Pro). Tap Settings → Plans → Creator →
  Subscribe to verify StoreKit 2 flow. Use a sandbox tester account.
  ```
- **Review Screenshot**: Build sonrası iPad Pro 12.9" subscription screen ekran görüntüsü (1024×1024 min)

---

## 2. Creator Yearly — `com.braavolabs.creator.yearly`

**Localization (English U.S.):**
- **Display Name**: `Creator (Annual)`
- **Description**:
  ```
  Creator plan — billed annually. Save 20% vs monthly. 3 AI companies, 100 monthly pipeline runs, 50K tokens/month.
  ```
- **Price**: **$182.40 USD** (= $19 × 12 × 0.80)
- **Duration**: 1 year (already set)
- **Review Notes** (yukarıdaki Creator notunun aynısı + "billed annually")

---

## 3. Pro Monthly — `com.braavolabs.pro.monthly`

- **Display Name**: `Pro`
- **Description**:
  ```
  For agencies and founders scaling across many brands. Up to 10 companies, 500 monthly pipeline runs, 250K tokens/month, priority support.
  ```
- **Price**: **$39.00 USD**
- **Review Notes**: Pro tier unlocks 10 companies, 500 runs, 250K tokens, priority human-in-the-loop support. Test via Settings → Plans → Pro.

---

## 4. Pro Yearly — `com.braavolabs.pro.yearly`

- **Display Name**: `Pro (Annual)`
- **Description**:
  ```
  Pro plan — billed annually. Save 20% vs monthly. 10 companies, 500 runs, 250K tokens/month, priority support.
  ```
- **Price**: **$374.40 USD** (= $39 × 12 × 0.80)

---

## 5. Business Monthly — `com.braavolabs.business.monthly`

- **Display Name**: `Business`
- **Description**:
  ```
  Team-scale autonomy with governance built in. Unlimited companies, 2500 monthly pipeline runs, 1M tokens/month, dedicated success manager, SAML SSO.
  ```
- **Price**: **$99.00 USD**

---

## 6. Business Yearly — `com.braavolabs.business.yearly`

- **Display Name**: `Business (Annual)`
- **Description**:
  ```
  Business plan — billed annually. Save 20%. Unlimited companies, 2500 runs, 1M tokens/month, dedicated success, SAML SSO.
  ```
- **Price**: **$950.40 USD** (= $99 × 12 × 0.80)

---

## Shared between all 6 subscriptions

**Family Sharing**: KAPALI bırak (B2B workflow, family share anlamsız)

**Group Reference Name**: `Braavolabs Pro Plans` (already set)

**Tax Category**: "Match to parent app" — yani app neyse subscription'lar da o (default)

**Auto-renewal**: Enabled (Apple default)

---

## Review Screenshot

Apple her subscription için **bir review screenshot** istiyor. Build sonrası:

1. Mobile app'i simülatörde (iPad Pro 12.9") aç
2. Settings → Plans → ilgili tier'a basıp Subscribe ekranını aç
3. Screenshot al
4. ASC subscription edit sayfasında "Choose File" → upload (min 1024×1024)

Tip: 1 screenshot 6'sı için **yeniden kullanılabilir** — Apple aynı ss'i tüm subscription'lara koymanıza izin verir.

---

## Submission

Her subscription metadata'sı tamamlandıktan sonra:
- "Save" butonu enable olur → tıkla
- Status: "Ready to Submit"
- Build EAS submit ile yüklendikten sonra reviewer otomatik 6'sını da görür

İlk binary upload + ilk subscription submission'dan sonra sonraki subscription'lar Subscriptions sekmesinden ayrı ayrı submit edilebilir.
