# YULAlab — yerel Codex girişi

Önce depo dışı yönetim belgelerindeki ortak bağlamı, ardından [bu reponun tek yerel ürün/güvenlik kaynağını](CLAUDE.md) oku. CLAUDE.md içindeki yerel bilgiler Codex ve Claude için aynıdır; teknik yöntemi model seçer, dosya işlem yetkisi üretmez.

Bu dosya Codex ve diğer kod ajanları içindir. Kısa tutulur; ayrıntı `CLAUDE.md`'dedir, çelişkide `CLAUDE.md` doğrudur.

## Yığın
- Expo SDK 54 + React Native 0.81 + React 19 + TypeScript · yönlendirme: expo-router · durum: zustand · stil: NativeWind
- pnpm 9.15.4 · Node 26.9.0 · Kurulum: `pnpm install --frozen-lockfile`
- Analiz (CI ile aynı): `pnpm lint` (= `tsc --noEmit`) · `npx expo-doctor` (CI sert kapı; `|| true` ekleme)
- Test (CI ile aynı): `pnpm test` (= `vitest run`) · güvenlik: `pnpm audit --audit-level=moderate`

## Kurallar
- **Minimal diff:** yalnız istenen dosyalara dokun; biçimlendirme/yeniden adlandırma turu yapma.
- Yerelleştirme: metinler `lib/i18n.ts` ve `lib/locales/<dil>.ts`; dil listesi `lib/localeRegistry.ts` (`SUPPORTED_LOCALES`, 14 dil); testler `lib/locale*.test.ts`. Yeni metni tüm dillere ekle, çeviri yoksa İngilizce bırak.
- Testler: kaynağın yanında `lib/*.test.ts` (Vitest); yeni davranışa test ekle, mevcut testi silme ya da atlatma.
- Konumlama "read + approve, don't build": mobil kontrol kanalıdır, üretim yüzeyi değil.
- Bitirmeden: analiz ve test temiz olmalı; çıktının son 5 satırını rapora koy.

## Dokunulmaz
- Sürüm numarası (`app.json`), imzalama ve EAS yapılandırması (`eas.json`) — yalnız açık talimatla.
- IAP/receipt kodu (riskli sınıf: kanıt + iki yazar olmayan teyit) ve fiyat/abonelik kimlikleri (değişiklik için kurucunun kendi sözü: fiyat/abonelik).
- Sır dosyaları (`.env*`, anahtarlar, ev dizinindeki sır klasörleri, ev dizinindeki Apple sır klasörü). `main`'e doğrudan push yok, PR ile.
- Bu depo dışındaki diğer şirket depoları.
