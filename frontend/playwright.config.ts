import { defineConfig } from "@playwright/test";

const API = "http://127.0.0.1:3100";
const WEB = "http://127.0.0.1:4174";

// e2e runs against a real backend (in-memory store, no Supabase) and a production build of the frontend,
// using the Chrome installed on this machine (no browser download).
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: WEB, channel: "chrome", locale: "he-IL", viewport: { width: 390, height: 844 }, trace: "retain-on-failure" },
  webServer: [
    {
      command: "npm --prefix ../backend run build && node ../backend/dist/server.js",
      url: `${API}/health`,
      env: { PORT: "3100", APP_ENV: "local", SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", ANTHROPIC_API_KEY: "" }, // no key: e2e must never reach the real scan service
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "npx vite build --outDir dist-e2e --emptyOutDir && npx vite preview --outDir dist-e2e --host 127.0.0.1 --port 4174 --strictPort",
      url: WEB,
      env: { VITE_API_URL: API },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
