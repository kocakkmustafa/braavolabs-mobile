# CLAUDE.md — Braavolabs Mobile (Expo + React Native)

Ortak şirket/ürün/servis/durum bağlamı için önce [YULAlab ortak girişini](../../../AGENTS.md) oku. Teknik yöntemi model seçer; bu dosya işlem yetkisi üretmez. Yerel ürün ve güvenlik bilgileri aşağıdadır.

braavolabs.com companion uygulaması: workspace izle, spend/risk kapılarını onayla, canlı run'ları yönlendir. **"Read + approve, don't build"** — konumlama gereği mobil kontrol kanalıdır, üretim yüzeyi değil. Tarihsel store satırı yeni canlı readback değildir; güncel durum ortak PROJECTS ve ürün makbuzlarındadır. Vizyon/durum: `../VENTURE.md` + `../workspace/` defterleri.


## Bilinmesi gerekenler
- **Worktree'ler:** güncel kayıtlı adaylar scratch altındadır; mevcut Git envanteri ve WIP korunur, eski `~/braavolabs-worktrees/` yolları güncel konum sayılmaz.
- IAP/receipt güvenlik sınırı riskli sınıftır; kanıtlı inceleme ve mevcut kurucu onayı sınırı korunur. Canlı IAP durumu tarihli sağlayıcı kanıtına bağlıdır.
- Sırlar repo klasöründe DURMAZ: Play SA `~/.secrets/yula/`, Apple .p8 `~/.appstoreconnect/` (.gitignore'da).
- Ana dal `main`. Commit/PR/merge tam yetki kararı (2026-11-13/14) kapsamında sorulmadan; mobil CI gizli depoda çalışmıyorsa kurucu kararı 2026-11-15 "Yerel testle sürsün": PR yorumunda tam paket + düşen listesi birebir; mağaza/fiyat/IAP kurucu onayı.
