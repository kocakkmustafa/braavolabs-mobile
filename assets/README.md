# Assets

Drop the following PNGs in this directory before submitting to the
stores. They're referenced from `app.json`; until you add them, Expo
uses its built-in defaults (which is fine for development).

| File                  | Size            | Purpose                          |
| --------------------- | --------------- | -------------------------------- |
| `icon.png`            | 1024×1024       | App icon (iOS + Play Store)      |
| `adaptive-icon.png`   | 1024×1024       | Android adaptive foreground       |
| `splash.png`          | 1284×2778 (any) | Splash logo, transparent bg ok   |
| `favicon.png`         | 48×48           | Web favicon                      |

After adding the files, re-enable the references in `app.json`:

```json
"icon": "./assets/icon.png",
"splash": { "image": "./assets/splash.png", ... },
"android": { "adaptiveIcon": { "foregroundImage": "./assets/adaptive-icon.png", ... } },
"web": { "favicon": "./assets/favicon.png", ... }
```

The brand reference is the cyan→purple gradient logo from the web app
(`packages/ui/public/braavolabs-logo.png` in the braavolabs.com repo).
