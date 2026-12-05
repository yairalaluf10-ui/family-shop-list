import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

const ORIGINS = ["https://frontend.example.com", "https://localhost", "capacitor://localhost"];
const app = buildApp(createService(new MemoryRepo(), { publish: async () => {} }), { allowedOrigins: ORIGINS });

const preflight = (origin: string) =>
  app.inject({ method: "OPTIONS", url: "/groups", headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });

describe("CORS for web and the native shells", () => {
  for (const o of ORIGINS)
    it(`allows ${o}`, async () => {
      const res = await preflight(o);
      expect(res.headers["access-control-allow-origin"]).toBe(o);
    });

  for (const o of ["https://evil.example.com", "http://localhost", "capacitor://evil", "null"])
    it(`does not allow ${o}`, async () => {
      const res = await preflight(o);
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });
});
