# Android and iPhone (Capacitor)

The native apps are the web app (`frontend/`) in a Capacitor shell. App id: `app.shoplist.family` (change it in
`capacitor.config.ts`, `android/app/build.gradle`, and the Xcode project **before** the first store submission).

**Status:** the projects are generated and configured, but were created on Windows without the Android SDK or Xcode.
Nothing native has been compiled or run yet. Treat the steps below as unverified until you have done them once.

## Build
```
cd frontend
npm run build          # bakes in VITE_API_URL / VITE_PUBLIC_URL / VITE_SUPABASE_*; set them for the target environment first
npx cap sync           # copies dist/ into android/ and ios/
npx cap open android   # Android Studio (needs the Android SDK + JDK 17+), then Run
npx cap open ios       # Xcode on a Mac (needs your Apple Team selected under Signing), then Run
```
Re-run `npm run build && npx cap sync` after every web change. `android/` and `ios/` are committed; their copies of
`dist/` are not.

## Links that open the app
Group links look like `https://<frontend-domain>/g/<token>`. Both stores verify the domain against files this site serves:
- **Android:** `public/.well-known/assetlinks.json`. Replace `REPLACE_WITH_SIGNING_KEY_SHA256_FINGERPRINT` with the SHA-256
  of the key the app is signed with (debug and release keys differ; list both). The host is set in
  `android/app/src/main/AndroidManifest.xml`.
- **iPhone:** `public/apple-app-site-association`. Replace `REPLACE_WITH_APPLE_TEAM_ID`. The host is set in
  `ios/App/App/App.entitlements` (Associated Domains capability; enable it for the app id in your Apple developer account).
- The host is currently the **Development** frontend domain. For Production, change the host in the manifest and the
  entitlements to the production domain and rebuild.
Until verification succeeds, links simply open in the browser (the required fallback).

## Backend settings per environment
- `ALLOWED_ORIGIN` must list the web origin **and** the native origins: `https://localhost` (Android) and
  `capacitor://localhost` (iPhone). Set on Development; do the same on Production.
- Frontend `VITE_PUBLIC_URL` = the public web origin. Inside the app `location.origin` is `https://localhost`, so shared
  links are built from this value.

## Behavior in the shell
Android back navigates (and exits at the home screen); share uses the native share sheet; incoming group links are routed
by `src/native.tsx` (only `/g/<48 hex>` links are accepted); Android backups are disabled so the local cache and group
links are not copied to cloud backups.
