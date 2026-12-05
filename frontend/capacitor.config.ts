import type { CapacitorConfig } from "@capacitor/cli";

// The native shell bundles the built web app (`dist`) and talks to the backend over HTTPS (VITE_API_URL is baked in at build).
const config: CapacitorConfig = {
  appId: "app.shoplist.family",
  appName: "רשימת קניות",
  webDir: "dist",
  server: { androidScheme: "https" },
};

export default config;
