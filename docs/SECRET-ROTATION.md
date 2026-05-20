# GitHub Mobile OAuth — Secret Rotation Status

**Tarih:** 2026-05-21
**Done:** Yeni secret üretildi, eski leaked + stale secret'ler GitHub'dan silindi, local backend .env güncellendi.

---

## ✅ Yapıldı

- [x] **Yeni client secret üretildi** (40-char hex, GitHub OAuth App "Braavolabs Mobile" ID 3612848)
- [x] **Eski leaked secret silindi**: `e5d57f...eb093e5f` (chat history'de yer alan, May 20)
- [x] **Stale unused secret silindi**: `*****a820b1a7` (May 21 üretilmiş ama hiç kullanılmamış)
- [x] **Local backend .env güncellendi**: `Web Sites/braavoolabs.com/.env` → `GITHUB_MOBILE_CLIENT_SECRET` artık yeni değer (file gitignored, leak'lemez)

## ⏳ Senin yapacağın — Lightsail prod .env update (1 dk)

Backend prod ortamında yeni secret'in aktif olması için:

```bash
# Local Mac'inde — secret'i kopyala
grep GITHUB_MOBILE_CLIENT_SECRET "/Users/mustafakaankocak/Documents/YULAlab-AI/Projects/Web Sites/braavoolabs.com/.env"

# Sonra Lightsail'e SSH
ssh ubuntu@<LIGHTSAIL_HOST>
cd /home/ubuntu/braavolabs   # veya repo nereye clone'sa
sudo nano .env               # GITHUB_MOBILE_CLIENT_SECRET=ac5c...0571 satırını değiştir
docker compose restart api   # API container restart

# Veya sed ile tek satırda (replace değişkenleri):
# ssh ubuntu@<HOST> "sudo sed -i 's|GITHUB_MOBILE_CLIENT_SECRET=.*|GITHUB_MOBILE_CLIENT_SECRET=<YENİ_VALUE>|' /home/ubuntu/braavolabs/.env && cd /home/ubuntu/braavolabs && sudo docker compose restart api"
```

**Yeni secret değeri**: bkz. `Web Sites/braavoolabs.com/.env` dosyasında `GITHUB_MOBILE_CLIENT_SECRET=...` satırı. Doğrudan oradan kopyala — bu doc'a yazılmadı (çift kopya bırakmamak için).

---

## Final secret durumu (GitHub OAuth App 3612848)

```
Client ID:        Ov23liW5DyKhYVDD3GeF       (public, safe to ship)
Active secret:    *****c4e30571              (ID 3647393, never used yet — bekliyor Lightsail update)
Deleted secrets:  *****eb093e5f (May 20, leaked in chat — REVOKED ✓)
                  *****a820b1a7 (May 21, stale unused — REVOKED ✓)
```

Mobile bundle'da değişiklik gerekmiyor — bundle'da sadece `EXPO_PUBLIC_GITHUB_CLIENT_ID` var, secret yok (zaten olmamalı).

---

## Doğrulama (Lightsail restart sonrası)

```bash
# Mobile app'te GitHub login dene (sandbox testflight build)
# Hata: "client_secret_invalid" → eski secret hâlâ aktif, .env update'i etkili olmamış
# Başarılı: token gelir, kullanıcı login olur

# Backend log'da:
docker compose logs api | grep -i github | tail -10
# Beklenen: "github mobile login success" satırları
```
