# App Review Demo Account

App Store + Play Store inceleyicilerine **uygulamayı içeriden test edebilmeleri** için verilecek hesap bilgileri. App Store Connect → "App Review Information" formu zorunlu kılar (yoksa "Cannot evaluate" gerekçesiyle reject).

> **Mail yönlendirme:** `appreview@braavolabs.com` adresi Cloudflare Email
> Routing ile `yula@yulalab.com` Google Workspace hesabına forward edilir.
> Bu sayede Apple/Google reviewer'a kurumsal-görünümlü bir adres veriyoruz
> ama mail teslimi gerçek bir mailbox'a düşüyor.

---

## 🔐 Credentials (App Review formuna girilecek)

```
Email:    appreview@braavolabs.com   (→ forwards to yula@yulalab.com)
Password: BraavoReview!2026
Workspace: AppReview Sandbox

Contact Email (developer side): yula@yulalab.com
```

**Workspace state:**
- 3 örnek company (ACTIVE, PAUSED, DRAFT)
- 5+ recent run (mix of COMPLETED + FAILED)
- 2 pending approval
- 1 draft awaiting review
- Plan: **PRO** (subscription mock — review esnasında satın alma gerekmesin)

---

## 🛠️ Hesabı Oluşturma — 2 Yol

### A) Production register flow (kolay, ben yapamam)

1. `https://braavolabs.com/auth/register` aç
2. Aşağıdaki bilgilerle kayıt ol:
   - Name: `App Reviewer`
   - Workspace: `AppReview Sandbox`
   - Email: `appreview@braavolabs.com`
   - Password: `BraavoReview!2026`
3. Email confirmation gelirse onayla
4. Login → workspace boş

**Sonra:** prod DB'ye SQL ile seed data ekle (aşağıdaki B'deki gibi)

### B) Backend script (otomatik seed)

`packages/api/scripts/seed-app-reviewer.ts` — varsa çalıştır:

```bash
cd "Web Sites/braavoolabs.com"
DATABASE_URL="postgres://prod-host..." \
  pnpm tsx packages/api/scripts/seed-app-reviewer.ts
```

Script şunları yapar:
- User + tenant oluşturur (yoksa)
- Plan'ı `PRO` set eder (Stripe bypass)
- `emailVerifiedAt = now()` (mail verification atlanır)
- 3 demo company + 5 run + 2 approval + 1 draft seed

---

## 📋 App Store Connect → App Review Information

App Store Connect → app → version 1.0 → **App Review Information** sekmesi:

| Alan | Değer |
|------|-------|
| **Sign-in required** | ✅ Yes |
| **User name** | `appreview@braavolabs.com` |
| **Password** | `BraavoReview!2026` |
| **Notes** | (aşağıdaki bloğu kopyala) |

### "Notes" alanına yapıştırılacak metin (EN):

```
Thank you for reviewing Braavolabs Mobile.

DEMO ACCOUNT:
- Email: appreview@braavolabs.com
- Password: BraavoReview!2026

WHAT TO TRY:
1. Sign in with the email above
2. Tap "Companies" → review the 3 sample AI companies
3. Tap "Approvals" → 2 pending spend approvals are queued for you;
   "Approve" or "Reject" either to see the audit log update
4. Tap "Workflows" → 5 recent runs are listed with full step traces

SIGN-IN OPTIONS:
- This screen offers Sign in with Apple, Google, and GitHub in
  addition to email/password. The demo account uses email/password.

IN-APP PURCHASES:
- The demo account is pre-provisioned as Pro, so no purchase is
  required to test gated features. Settings → Plans is included
  for completeness; sandbox purchases will work with a sandbox
  tester account if you'd like to verify the subscription flow.

PUSH NOTIFICATIONS:
- Push registration happens after sign-in. To force a test push,
  trigger an approval action from the web dashboard at
  https://braavolabs.com (same account) — the mobile device will
  receive a real-time approval notification.

ACCOUNT DELETION:
- Settings → Delete Account demonstrates the full GDPR deletion
  flow (Apple Guideline 5.1.1(v)). It cascades through every
  database table tied to this user.

If you run into any issue or need a fresh account state, please
reply to this submission and we'll reset within 24h.

Thanks!
— Braavolabs Team
```

### "Notes" alanına yapıştırılacak metin (TR — Play Console için ek):

```
Test Hesabı:
- E-posta: appreview@braavolabs.com
- Şifre:   BraavoReview!2026

Ne deneyebilirsiniz:
1. Yukarıdaki e-posta ile giriş yapın
2. "Companies" sekmesi — 3 örnek AI şirketi
3. "Approvals" — 2 bekleyen harcama onayı; biri için "Approve" deyin
4. "Workflows" — 5 tamamlanmış run + ayrıntılı adım kayıtları

Sorularınız için: yula@yulalab.com
```

---

## ⚠️ Güvenlik Notları

- **Bu hesap üretim ortamında gerçek bir kullanıcı.** Her review döneminde aynı credentials kullanılır.
- Şifreyi rotate etme: review onayı geldikten sonra şifreyi karmaşıklaştır + sonraki submission'da yenisini gir. Aksi takdirde public knowledge.
- Hesabın workspace'i **diğer hesaplarla ilişkili değil** — silindiğinde sadece kendi data'sı gider.
- API rate limit'ler bu hesabı normal user gibi muamele eder; reviewer bot davranışı flag'lenirse Apple'a "yes that's our test account" diye review notu yazıyoruz zaten.

---

## 🔄 Play Console — Aynı Hesap

Play Console → app → **App content → App access** sekmesi:

- "Login required" → ✅
- Username: `appreview@braavolabs.com`
- Password: `BraavoReview!2026`
- Optional instructions: yukarıdaki TR metni

Google testçileri Apple kadar interaktif değil, çoğunlukla otomatik araç + 1-2 manuel adım, ama hesap olmadan bazı taramalar başarısız oluyor.

---

## 🔁 Hesabı Sıfırlama (Submission Sonrası)

Review onaylandıktan sonra workspace bir miktar "doldu" olur (test approval'ları, vb.). Bir sonraki submission'dan önce sıfırla:

```bash
# packages/api/scripts/reset-app-reviewer.ts (eğer eklersek)
DATABASE_URL="postgres://..." pnpm tsx packages/api/scripts/reset-app-reviewer.ts
```

Yoksa manuel: tüm `runs`, `approvals`, `drafts` rows'ı tenantId=AppReview için DELETE → seed'i tekrar koştur.
