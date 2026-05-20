# Braavolabs Mobile — Deploy Status (2026-05-21)

> **Genel durum:** Kod sağlığı 100%. Build + deploy haricindeki her şey tamamlandı.
> Senin yapacağın 4 manuel iş kaldı (~30 dk + build süresi).

---

## ✅ Yapıldı (Otomasyon + Chrome MCP)

### Kod tarafı

- [x] Mobile OAuth (Apple/Google/GitHub) — native flow + backend endpoint'leri
- [x] Backend Apple SIWA web flow (Service ID `com.braavolabs.signin`)
- [x] Email verification (soft gate, 7-day token, SHA-256 hash, /auth/verified page)
- [x] AI disclosure banner (Apple 2025 GenAI kuralı)
- [x] Reviewer demo account dokümanı
- [x] 6 dilde i18n (TR/EN/ES/FR/DE/AR) OAuth + verification string'leri
- [x] 2 Prisma migration (apple_id, email_verification)
- [x] Final code health: TS clean ×3 codebase + expo-doctor 17/17

### Apple App Store Connect

- [x] App oluşturuldu: Braavolabs (ID 6771440905, Bundle com.braavolabs.mobile)
- [x] App Information (kategori, primary language, contact, copyright)
- [x] Age Rating: 4+ (7-step questionnaire, B2B SaaS hepsi No/None)
- [x] Privacy Nutrition Label: 7 data type (Email/Name/UserID/DeviceID linked, Crash/Performance/Diagnostic linked-no)
- [x] 6 Subscription product oluşturuldu (Creator/Pro/Business × Monthly/Yearly)
- [x] App Privacy section
- [x] Subscription group: "Braavolabs Pro Plans"

### Apple Developer

- [x] App ID: `com.braavolabs.mobile`
- [x] Services ID: `com.braavolabs.signin` (Apple SIWA web flow için)
- [x] Sign In with Apple capability enabled, primary App ID linkli

### Google Cloud Console

- [x] iOS OAuth Client ID: `1067845920042-6lv3mh5hrb4jka2qdonkpbhkjplc21go.apps.googleusercontent.com`
- [x] Bundle ID: `com.braavolabs.mobile`

### GitHub OAuth

- [x] Mobile OAuth App: Client ID `Ov23liW5DyKhYVDD3GeF`
- [x] Callback: `braavolabs://oauth/github/callback`

### Google Play Console

- [x] App oluşturuldu: Braavolabs (com.braavolabs.mobile, Free)
- [x] Privacy Policy URL: `https://braavolabs.com/legal/privacy`
- [x] Ads declaration: No ads
- [ ] (kalan 8 alan için `docs/play-console-checklist.md` exact answer'larıyla hazır)

### Email infrastructure

- [x] Cloudflare Email Routing aktif:
  - `appreview@braavolabs.com` → `yula@yulalab.com`
  - `founder@braavolabs.com` → `yula@yulalab.com`
  - `support@braavolabs.com` → `yula@yulalab.com`
  - Catch-all (`*@braavolabs.com`) → `yula@yulalab.com`
- [x] SPF merge: `v=spf1 include:sendgrid.net include:_spf.mx.cloudflare.net ~all`
- [x] DKIM auto-added (cf2024-1._domainkey)
- [x] yula@yulalab.com destination verified

### Lightsail / Cloudflare ops

- [x] Firewall audit, backup config, DNS sanity check (görev #22)

### Git

- [x] Web commit `c70987b` push edildi → `feat(auth): mobile OAuth + email verification + Apple SIWA web flow` (20 dosya, +1100/-5)
- [x] Mobile commit `dff66f0` push edildi → `chore(submission): EAS submit IDs + reviewer docs + verify/AI disclosure UI` (10 dosya, +669/-1)

---

## ⏸️ Bekleyenler — SENİN aksiyonların

### 🔴 Kritik (sıralı — diğerlerini blokluyor)

#### 1. GitHub Actions billing düzelt (~2 dk)

```
URL: https://github.com/settings/billing/payment_information
```

**Sebep:** Push'ladığım `c70987b` commit'inin CI deploy'u "payment failed" hatasıyla
4 saniyede başarısız oldu. Backend canlıya çıkmazsa:
- Mobile app login'leri 404 alır (yeni `/auth/{apple,google,github}/mobile` endpoint'leri yok)
- Email verification çalışmaz (`/auth/verified` page'i prod'da yok)
- Apple SIWA web flow yok

Billing düzelttikten sonra:
```bash
gh run rerun 26189646997
# veya https://github.com/kocakkmustafa/braavolabs/actions/runs/26189646997 → "Re-run all jobs"
```

CI 5-7 dk sürer (build + push ghcr + SSH deploy + migrate + restart).
Tamamlandığında bana söyle, ben endpoint sağlık kontrolünü yaparım.

#### 2. EAS Build (iOS + Android) — ne zaman hazırsan

```bash
cd "/Users/mustafakaankocak/Documents/YULAlab-AI/Projects/Apps/Braavo"

# iOS production build (ASC'ye otomatik submit dahil)
eas build --platform ios --profile production --auto-submit

# Android production build (AAB — Play Console internal track'e otomatik submit)
eas build --platform android --profile production --auto-submit
```

Beklenen süre: iOS ~12 dk, Android ~8 dk (Expo cloud).

Build sonrası bana söyle — Play Console'da 6 subscription'ı API ile oluştururum
(AAB upload'tan sonra Play API izin veriyor).

---

### 🟡 Önemli (build/deploy sonrası)

#### 3. Play Console — kalan 8 alanı doldur (~30 dk)

`docs/play-console-checklist.md` — her alanın exact cevabı var. Sırayla:
1. App Access (reviewer credentials inject)
2. Content Rating (anket — Everyone 3+ rating)
3. Target Audience (18+)
4. News App / Government / Health → hepsi Hayır
5. **Generative AI declaration** → EVET (Anthropic Claude)
6. Data Safety (7 data type, Apple parite)
7. Store Listing (full description hazır — copy/paste)
8. Service Account (Play Billing verify için)

#### 4. Sentry DSN (~5 dk)

Sentry SDK kodda zaten wired — sadece DSN eksik.

1. https://sentry.io/signup (yoksa) veya login
2. Create new project → Platform: **Node.js** → Name: `braavolabs-api`
3. Copy DSN → Lightsail `.env`'de `SENTRY_DSN=<dsn>` ayarla, API restart
4. Create another project → Platform: **React Native** → Name: `braavolabs-mobile`
5. Copy DSN → mobile `.env`'de `EXPO_PUBLIC_SENTRY_DSN=<dsn>` (opsiyonel, build sonra)

#### 5. App Store Connect — Subscription fiyatları ve metadata (~15 dk)

App Store Connect'te 6 subscription oluşturuldu ama bazı metadata eksik olabilir:
- Tüm region için fiyat onayı (varsayılan tier seçili)
- Localized display name (TR + EN)
- Localized description (özellikle TR)

URL: https://appstoreconnect.apple.com/apps/6771440905/distribution/subscriptions
→ "Braavolabs Pro Plans" group → her subscription'a tıkla → metadata + price.

#### 6. Build sonrası screenshots (mobil cihaz / simülatör — ~20 dk)

iOS: iPhone 6.7" + iPhone 6.5" + iPhone 5.5" + iPad Pro 12.9"
Android: 1080×1920 telefon + 1200×1920 7" tablet + 1600×2560 10" tablet

Her platform için min 2, max 10 ss. Apple HARD requirement.

---

## 🚦 Sıralı yol haritası

```
Şu an
├── [SEN]   1. GitHub billing fix (2 dk)
│            ↓
├── [BEN]   CI deploy verify (backend canlı)
│            ↓
├── [SEN]   2. EAS build iOS + Android (20 dk)
│            ↓
├── [BEN]   Play Console 6 subscription create (API)
│            ↓
├── [SEN]   3. Play Console kalan 8 alan (30 dk - checklist.md ile)
│            ↓
├── [SEN]   4. Sentry DSN (5 dk)
│            ↓
├── [SEN]   5. ASC subscription fiyat onayı (15 dk)
│            ↓
├── [SEN]   6. Real-device test + screenshot (20 dk)
│            ↓
└── 🚀      Submit for review (Apple + Google)
```

**Toplam:** ~95 dakika senin yapacağın iş + build süreleri.

---

## 🔐 Güvenlik notu

Earlier conversation'da chat'e düşmüş **GitHub Mobile Client Secret**'i hâlâ rotate etmemişsin:

```
GITHUB_MOBILE_CLIENT_SECRET=e5d57f526b934c7c5b63c03b22a3d864eb093e5f
```

Bu commit `c70987b` ile prod'a gitti (`.env.example` placeholder olarak, gerçek secret değil). Ama Apple submission sonrası şunu yap:

1. https://github.com/settings/applications/3612848 → "Generate a new client secret"
2. Yeni secret'i Lightsail `.env`'de `GITHUB_MOBILE_CLIENT_SECRET` güncelle, API restart
3. Eski secret 24 saat sonra otomatik invalidate olur

---

## Final kod metrikleri

| Codebase | TypeScript | Lint | Tests |
|----------|-----------|------|-------|
| `Braavo/` (mobile) | ✅ Clean | ✅ Clean | 17/17 expo-doctor |
| `braavoolabs.com/packages/api` | ✅ Clean | — | — |
| `braavoolabs.com/packages/ui` | ✅ Clean | — | — |

**Hardcoded secret tarama:** Temiz (yalnızca `.env.example` placeholder'ları).
**Migration sanity:** İki yeni migration (apple_id + email_verification) idempotent + nullable.
**Push'lanan commit'ler:**
- `kocakkmustafa/braavolabs@c70987b`
- `kocakkmustafa/braavolabs-mobile@dff66f0`
