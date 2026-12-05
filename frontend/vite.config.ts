import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  preview: { allowedHosts: true, headers: { "x-content-type-options": "nosniff" } },
  test: { include: ["src/**/*.test.ts"] },
});
