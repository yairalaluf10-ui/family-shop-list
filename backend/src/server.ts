import { buildApp } from "./app.js";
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
const app = buildApp(createService(repo, broadcaster), { allowedOrigins, logger: true });

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });
