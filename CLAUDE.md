# CLAUDE.md — Braavolabs Mobile (Expo + React Native)

braavolabs.com companion uygulaması: workspace izle, spend/risk kapılarını onayla, canlı run'ları yönlendir. **"Read + approve, don't build"** — konumlama gereği mobil kontrol kanalıdır, üretim yüzeyi değil. Store durumu: iOS 1.0.2 CANLI · Android kapalı test. Vizyon/durum: `../VENTURE.md` + `../workspace/` defterleri.

## Komutlar
```bash
pnpm install
pnpm test          # vitest
pnpm lint          # tsc --noEmit
pnpm start         # expo start
pnpm ios / android # expo run:<platform>
# store build'leri: EAS — release-devops akışı, kurucu-kapılı
```

## Bilinmesi gerekenler
- **Worktree'ler:** `~/braavolabs-worktrees/e8-offline` + `expo54-upgrade` bu reponun dallarını taşır — `git worktree list` ile gör; worktree dallarını lokal silme.
- IAP canlı (App Store) — IAP/receipt koduna dokunmak = riskli sınıf (Opus + kurucu).
- Sırlar repo klasöründe DURMAZ: Play SA `~/.secrets/yula/`, Apple .p8 `~/.appstoreconnect/` (.gitignore'da).
- Ana dal `main`; push öncesi kurucuya sor.
