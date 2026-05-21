# Play Console Service Account — Setup Status

## ✅ Yapıldı (otomatik)

- Mevcut JSON bulundu: `~/Downloads/gen-lang-client-0228037146-9db3b09999e0.json`
  - Type: `service_account`
  - Project: `gen-lang-client-0228037146` (Google Cloud — OAuth iOS Client ID'lerin de aynı projede)
  - Account: `burunfarki-iap-verify@gen-lang-client-0228037146.iam.gserviceaccount.com`
- Base64 encoded (3220 chars) + Lightsail prod `.env`'e push edildi → `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`
- `compose.prod.yaml` IAP env vars forwarding eklendi (commit `5a18de3`)
- API container force-recreated, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON=SET` doğrulandı

## ⏳ Eksik — Sen yapacaksın (5 dk, Play Console UI)

Backend artık JSON'u okuyabiliyor. Şimdi Google Play tarafının bu service account'a **braavolabs uygulamasına erişim izni** vermesi gerek.

### Adımlar

1. **https://play.google.com/console/u/0/developers/6869748413101138395** — sidebar'dan:
   - "Kullanıcılar ve izinler" tıkla
   - Sağ üstte sekmelerden: **API erişimi** (API access) sekmesine geç
   - URL: `.../users-and-permissions/api`

2. **"Linked Service Accounts"** bölümünde mevcut:
   - Eğer `burunfarki-iap-verify@gen-lang-client-0228037146.iam.gserviceaccount.com` zaten görünüyorsa: **"Grant access" / "Manage access"** tıkla
   - Görünmüyorsa: **"Link existing service account"** → yukarıdaki email'i gir → onayla

3. **İzinler dialogu açılınca:**

   | Permission | Tier | Required for |
   |-----------|------|-------------|
   | View app information and download bulk reports | All apps OR seç: Braavolabs | Genel okuma |
   | View financial data, orders, and cancellation survey responses | Braavolabs (Manage orders) | IAP receipt verify |
   | Manage orders and subscriptions | Braavolabs | Refund / cancel etc. |

4. **Apply / Save** — service account 5-10 dk içinde aktif olur.

5. **Android Publisher API enable**:
   - https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com?project=gen-lang-client-0228037146
   - "ENABLE" butonu varsa tıkla. Yoksa zaten aktif (burunfarki için açılmış olabilir).

### Doğrulama

Build sonrası TestFlight / Play internal'dan abonelik satın al → backend log:

```bash
ssh ubuntu@63.180.74.27 "sudo docker logs aicos-api --tail 50 | grep -i 'google.play\|iap.*google\|androidpublisher'"
```

Başarılı: `purchase verified, entitlement granted` benzeri.
Hata: `403 The current user has insufficient permissions to perform the requested operation` → izin tier'ı yetersiz, dialogu tekrar gözden geçir.

---

## Service account adı temizliği (opsiyonel)

Adı `burunfarki-iap-verify` çünkü başka uygulama için yapılmıştı. Tek service account ile iki uygulamayı verify etmek **çalışır** (Google izin verir) ama isim kafa karıştırıcı.

İstersen:
- **A) Reuse (recommended)**: aynı JSON'u kullan, sadece Play Console'da iki uygulama erişimi ver. Tek yer maintenance.
- **B) Yeni SA oluştur**: Google Cloud Console → IAM → Service Accounts → CREATE → name: `braavolabs-iap-verify` → JSON key indir → aynı şekilde Lightsail'e push. İki ayrı SA, izolasyon yüksek.

A daha hızlı, B daha düzenli. İkisi de güvenli.

---

## Apple StoreKit 2 — ✅ TAMAM (burunfark'tan reuse)

Burunfark için oluşturulan key, Apple'ın "1 key tüm uygulamalar" kuralı gereği braavolabs için de kullanılıyor:

- **Issuer ID**: `e707ab16-c0d3-47d3-8f7f-2ab7f71e0239`
- **Key ID**: `CC8GRUJHD7` (named `burunfarki-iap-verify`, role `App Manager`)
- **Private key (.p8)**: `~/burunfarki-apple-api-key.p8` (mac local), `/opt/braavolabs/app/secrets/apple-key.p8` (Lightsail, mode 400 root-only)

Lightsail `.env`'de 4 env single-line `\n`-escaped formatta set edildi:
- `APPLE_ISSUER_ID`, `APPLE_KEY_ID`, `APPLE_BUNDLE_ID`, `APPLE_PRIVATE_KEY`

env.ts'e `\n` → newline transform eklendi (commit `6da4dcf`). API image rebuild edilince devreye giriyor.
