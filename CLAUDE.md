# CLAUDE.md — Braavolabs Mobile (Expo + React Native)

Ortak şirket/ürün/servis/durum bağlamı depo dışı yönetim belgelerindedir; gerekirse oradan oku. Teknik yöntemi model seçer; bu dosya işlem yetkisi üretmez. Yerel ürün ve güvenlik bilgileri aşağıdadır.

braavolabs.com companion uygulaması: workspace izle, spend/risk kapılarını onayla, canlı run'ları yönlendir. **"Read + approve, don't build"** — konumlama gereği mobil kontrol kanalıdır, üretim yüzeyi değil. Tarihsel store satırı yeni canlı readback değildir; güncel durum depo dışı yönetim belgelerinde ve ürün makbuzlarındadır. Vizyon/durum: depo dışı yönetim belgeleri.


## Bilinmesi gerekenler
- **Worktree'ler:** güncel worktree adayları yerel geçici klasörlerdedir; mevcut Git envanteri ve WIP korunur, eski yerel worktree yolları güncel konum sayılmaz.
- IAP/receipt güvenlik sınırı riskli sınıftır: kanıtlı inceleme ve iki bağımsız (yazar olmayan) teyit şart; fiyat/abonelik değişikliği ayrıca kurucunun kendi sözünü bekler. Canlı IAP durumu tarihli sağlayıcı kanıtına bağlıdır.
- Sırlar repo klasöründe DURMAZ: Play SA anahtarı ev dizinindeki sır klasöründe, Apple .p8 ev dizinindeki ayrı sır klasöründe (.gitignore'da).
- Ana dal `main`. Birleştirme ek onay beklemeden yapılır: yazar olmayan gözden geçiren teyidi + yerel tam test (özel depoda CI koşmuyorsa), normal merge, baş SHA'ya kilitli. Mobil CI gizli depoda çalışmıyorsa PR yorumunda tam paket + düşen listesi birebir yazılır. Kuyruktaki işi sürdürmek ve mağazaya elle yayınla göndermek ek onay gerektirmez.
- Kurucunun kendi sözünü yalnız beş iş bekler (depo dışı yönetim belgelerinde): yeni para harcama · canlı veride geri alınamaz silme · sır girme · 2.0'ın mağazada halka açılması · fiyat/abonelik değişikliği.
