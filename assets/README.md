# Mobile assets

The following PNGs are present and configured in `app.json` (verified 2026-09-22).
The native splash uses the `expo-splash-screen` plugin.

| File | Actual dimensions | Use |
| --- | --- | --- |
| `icon.png` | 1024 × 1024 | iOS and application icon |
| `adaptive-icon.png` | 1024 × 1024 | Android adaptive foreground |
| `splash.png` | 1284 × 2778 | Splash image |
| `favicon.png` | 48 × 48 | Web favicon |
| `play-icon-512.png` | 512 × 512 | Play listing icon |
| `play-feature-graphic.png` | 1024 × 500 | Play feature graphic |

The app icon is RGB without an alpha channel. The adaptive foreground retains
transparency. These checks verify local files and references; they do not prove
store upload or approval.

Capture listing screenshots from a fresh accepted native build. Keep each image
with its platform, locale, build/source identity and actual screen description.
Use clearly synthetic demonstration content and avoid personal information.
Screenshots of unimplemented or inaccessible features must not be presented as
current product behavior. Provider-specific device sizes and final upload remain
part of the release checks in `../MANUAL-DEPLOY.md`.
