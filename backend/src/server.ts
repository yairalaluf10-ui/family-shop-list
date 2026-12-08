import { buildApp } from "./app.js";
import { createAnthropicScanner } from "./scan.js";
import { createService } from "./service.js";
import { MemoryRepo } from "./store/memory.js";
import { SupabaseBroadcaster, SupabaseRepo } from "./store/supabase.js";
import type { Broadcaster, Repo } from "./types.js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

let repo: Repo;
let broadcaster: Broadcaster;
if (url && key) {
  repo = new SupabaseRepo(url, key);
  broadcaster = new SupabaseBroadcaster(url, key);
} else if (process.env.APP_ENV === "production" || process.env.APP_ENV === "development") {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
} else {
  console.warn("No Supabase config: using in-memory store (local development only)");
  repo = new MemoryRepo();
  broadcaster = { publish: async () => {} };
}

const allowedOrigins = (process.env.ALLOWED_ORIGIN ?? "").split(",").map((s) => s.trim()).filter(Boolean);
// Fail closed: a deployed environment must name its frontend origin(s); only local dev may allow any origin.
if (url && key && allowedOrigins.length === 0) throw new Error("ALLOWED_ORIGIN is required when Supabase is configured");
// Rate limits are on in the deployed environments (they sit behind the Railway proxy); off for local development.
// TRUST_PROXY = number of proxy hops in front of the server (default 2 on Railway: edge + internal proxy, measured on Dev), so the limiter sees the real client IP.
const deployed = process.env.APP_ENV === "production" || process.env.APP_ENV === "development";
const trustProxy = Number(process.env.TRUST_PROXY ?? 2);
// Photo scanning needs an Anthropic API key (server-side secret); without one the endpoint answers 503.
const anthropicKey = process.env.ANTHROPIC_API_KEY;
const scanner = anthropicKey ? createAnthropicScanner({ apiKey: anthropicKey, ...(process.env.SCAN_MODEL ? { model: process.env.SCAN_MODEL } : {}) }) : undefined;
const app = buildApp(createService(repo, broadcaster), {
  ...(scanner ? { scanner } : {}),
  ...(process.env.SCAN_DAILY_LIMIT ? { scanDailyLimit: Number(process.env.SCAN_DAILY_LIMIT) } : {}),
  allowedOrigins,
  logger: true,
  ...(deployed ? { rateLimit: {}, trustProxy } : {}),
});

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });
