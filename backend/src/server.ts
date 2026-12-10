import { buildApp } from "./app.js";
import { createOpenAIClassifier } from "./aiClassify.js";
import { createOpenAIScanner } from "./scan.js";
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
// Photo scanning needs an OpenAI API key (server-side secret); without one the endpoint answers 503.
const openaiKey = process.env.OPENAI_API_KEY;
const scanner = openaiKey
  ? createOpenAIScanner({
      apiKey: openaiKey,
      ...(process.env.SCAN_MODEL ? { model: process.env.SCAN_MODEL } : {}),
      onFailure: (f) => console.error(JSON.stringify({ msg: "scan_failed", ...f })), // status/code only
    })
  : undefined;
// Names the keyword dictionary does not know are filed by the AI (same key; off without it). CLASSIFY_MODEL / CLASSIFY_DAILY_LIMIT tune it.
const aiClassify = openaiKey
  ? createOpenAIClassifier({
      apiKey: openaiKey,
      ...(process.env.CLASSIFY_MODEL ? { model: process.env.CLASSIFY_MODEL } : {}),
      ...(process.env.CLASSIFY_DAILY_LIMIT ? { dailyLimit: Number(process.env.CLASSIFY_DAILY_LIMIT) } : {}),
      onFailure: (f) => console.error(JSON.stringify({ msg: "classify_failed", ...f })), // status/code only
    })
  : undefined;
const app = buildApp(createService(repo, broadcaster, Date.now, undefined, aiClassify), {
  ...(scanner ? { scanner } : {}),
  ...(process.env.SCAN_DAILY_LIMIT ? { scanDailyLimit: Number(process.env.SCAN_DAILY_LIMIT) } : {}),
  allowedOrigins,
  logger: true,
  ...(deployed ? { rateLimit: {}, trustProxy } : {}),
});

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });
