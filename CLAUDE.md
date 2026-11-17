# CLAUDE.md — Braavolabs Mobile (Expo + React Native)

Ortak şirket/ürün/servis/durum bağlamı için önce [YULAlab ortak girişini](../../../AGENTS.md) oku. Teknik yöntemi model seçer; bu dosya işlem yetkisi üretmez. Yerel ürün ve güvenlik bilgileri aşağıdadır.

braavolabs.com companion uygulaması: workspace izle, spend/risk kapılarını onayla, canlı run'ları yönlendir. **"Read + approve, don't build"** — konumlama gereği mobil kontrol kanalıdır, üretim yüzeyi değil. Tarihsel store satırı yeni canlı readback değildir; güncel durum ortak PROJECTS ve ürün makbuzlarındadır. Vizyon/durum: `../VENTURE.md` + `../workspace/` defterleri.


## Bilinmesi gerekenler
- **Worktree'ler:** güncel kayıtlı adaylar scratch altındadır; mevcut Git envanteri ve WIP korunur, eski `~/braavolabs-worktrees/` yolları güncel konum sayılmaz.
- IAP/receipt güvenlik sınırı riskli sınıftır; kanıtlı inceleme ve mevcut kurucu onayı sınırı korunur. Canlı IAP durumu tarihli sağlayıcı kanıtına bağlıdır.
- Sırlar repo klasöründe DURMAZ: Play SA `~/.secrets/yula/`, Apple .p8 `~/.appstoreconnect/` (.gitignore'da).
- Ana dal `main`. Merge, kurucu kararının kapsadığı yerde sorulmadan yapılır: vault `10 Holding/⚖️ Karar — Tam yetki ve onaysız sürdürme (2026-11-13).md` ve "⚖️ Karar — RBAC, tokenUrl, şirket bütçesi, model kipleri, canlıya çıkış (2026-11-15)" md.6 ("Yerel testle sürsün"). Mobil CI gizli depoda çalışmıyorsa PR yorumunda tam paket + düşen listesi birebir yazılır. Mağaza/fiyat/IAP kurucu onayı ister.
