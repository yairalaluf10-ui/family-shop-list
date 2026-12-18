import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { createDailyBudget, parseScanRequest, SCAN_LIMITS, type Scanner } from "./scan.js";
import type { Service } from "./service.js";
import { HttpError } from "./types.js";

type Body = Record<string, unknown>;

/** The group token is a bearer secret and the query string may hold a display name: never log them. */
export function redactUrl(url: string): string {
  return url.split("?")[0]!.replace(/^\/g\/[^/]+/, "/g/[token]");
}

const BODY_LIMIT = 32 * 1024;

/** Abuse limits (in-memory counters: the backend runs as a single instance). `general` is per client IP per minute. */
export interface RateLimits {
  general: number;
  /** creating groups, per client IP per hour */
  createGroup: number;
  /** delete-group attempts, per group token per 10 minutes (slows guessing the creator name from any number of IPs) */
  deleteGroup: number;
  /** photo scans, per client IP per hour (each one costs a paid model call) */
  scan: number;
}
export const DEFAULT_RATE_LIMITS: RateLimits = { general: 120, createGroup: 10, deleteGroup: 5, scan: 10 };

/** Blocks that last far longer than a minute get their own error code, so the client can say so. */
const isLongBlock = (req: { method: string; routeOptions: { url?: string } }) =>
  req.method === "POST" && (req.routeOptions.url === "/groups" || req.routeOptions.url === "/g/:token/scan");

export function buildApp(
  service: Service,
  opts: {
    allowedOrigins?: string[];
    logger?: boolean;
    logStream?: { write(msg: string): void };
    /** Off unless given (local dev and most tests). */
    rateLimit?: Partial<RateLimits>;
    /** Number of reverse proxies in front of the server, so `req.ip` is the real client and not the proxy. */
    trustProxy?: number;
    /** Reads items off a photo. Without it the scan endpoint answers 503 scan_unavailable. */
    scanner?: Scanner;
    /** Scans allowed per day across everyone (cost circuit breaker). Default 200. */
    scanDailyLimit?: number;
  } = {},
) {
  const limits = opts.rateLimit ? { ...DEFAULT_RATE_LIMITS, ...opts.rateLimit } : null;
  const app = Fastify({
    bodyLimit: BODY_LIMIT,
    ...(opts.trustProxy ? { trustProxy: (_addr: string, hop: number) => hop < opts.trustProxy! } : {}),
    logger: opts.logger
      ? {
          ...(opts.logStream ? { stream: opts.logStream } : {}),
          serializers: {
            req: (req: { method: string; url: string }) => ({ method: req.method, url: redactUrl(req.url) }),
          },
        }
      : false,
  });

  void app.register(cors, {
    origin: opts.allowedOrigins?.length ? opts.allowedOrigins : true,
    methods: ["GET", "POST", "PATCH", "DELETE"],
  });

  if (limits)
    void app.register(rateLimit, {
      global: true,
      max: limits.general,
      timeWindow: 60_000,
      errorResponseBuilder: (req) => ({ statusCode: 429, error: isLongBlock(req) ? "rate_limited_long" : "rate_limited" }),
    });

  // Fastify's default 404 handler logs the raw URL (including the group token); answer without logging it.
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: "not_found" }));

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code });
    // Malformed JSON, oversized body, wrong content type, etc. are client errors, not server errors.
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.status(429).send({ error: isLongBlock(_req) ? "rate_limited_long" : "rate_limited" });
    if (status && status >= 400 && status < 500) return reply.status(status).send({ error: status === 413 ? "payload_too_large" : "bad_request" });
    app.log.error(err);
    return reply.status(500).send({ error: "internal_error" });
  });

  // Routes live in a plugin that loads after the rate limiter, so the limiter's route hook sees every one of them.
  void app.register(async (app) => {
    // Delete-group attempts per group token (any IP). Kept by hand rather than as a route-level plugin limit, because a
    // route-level limit would replace the per-IP limit on this route and random tokens could then be tried without bound.
    const DELETE_WINDOW_MS = 10 * 60_000;
    const attempts = new Map<string, { n: number; until: number }>();
    const deleteAttemptAllowed = (token: string): number | null => {
      if (!limits) return null;
      const now = Date.now();
      if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k);
      let e = attempts.get(token);
      if (!e || e.until <= now) attempts.set(token, (e = { n: 0, until: now + DELETE_WINDOW_MS }));
      if (e.n >= limits.deleteGroup) return Math.ceil((e.until - now) / 1000);
      e.n++;
      return null;
    };

    const env = () => process.env.APP_ENV ?? process.env.RAILWAY_ENVIRONMENT_NAME ?? "local";
    app.get("/health", async () => ({ status: "ok", env: env() }));

    app.post("/groups", { config: { rateLimit: limits ? { max: limits.createGroup, timeWindow: 3_600_000 } : false } }, async (req, reply) => {
      const b = (req.body ?? {}) as Body;
      return reply.status(201).send(await service.createGroup(b.name, b.displayName));
    });

    const scanBudget = createDailyBudget(opts.scanDailyLimit ?? 200);
    app.post<{ Params: { token: string } }>(
      "/g/:token/scan",
      { bodyLimit: SCAN_LIMITS.bodyBytes, config: { rateLimit: limits ? { max: limits.scan, timeWindow: 3_600_000 } : false } },
      async (req, reply) => {
        await service.requireGroup(req.params.token);
        if (!opts.scanner) return reply.status(503).send({ error: "scan_unavailable" });
        const image = parseScanRequest(req.body);
        if (!scanBudget.take()) return reply.status(429).send({ error: "scan_budget" });
        return { items: await opts.scanner(image) };
      },
    );

    type TokenParams = { Params: { token: string } };
    type ItemParams = { Params: { token: string; id: string } };

    app.get<TokenParams & { Querystring: { displayName?: string } }>("/g/:token", async (req) =>
      service.snapshot(req.params.token, req.query.displayName),
    );
    app.delete<TokenParams>(
      "/g/:token",
      async (req, reply) => {
      const wait = deleteAttemptAllowed(req.params.token);
      if (wait !== null) return reply.status(429).header("retry-after", String(wait)).send({ error: "rate_limited_long" });
      await service.deleteGroup(req.params.token, ((req.body ?? {}) as Body).displayName);
      return reply.status(204).send();
    },
    );

    // Same per-token attempt limit as deleting: both are creator-only actions guarded by the display name.
    app.post<TokenParams>("/g/:token/rotate-link", async (req, reply) => {
      const wait = deleteAttemptAllowed(req.params.token);
      if (wait !== null) return reply.status(429).header("retry-after", String(wait)).send({ error: "rate_limited_long" });
      return service.rotateLink(req.params.token, ((req.body ?? {}) as Body).displayName);
    });

    app.post<TokenParams>("/g/:token/categories", async (req, reply) =>
      reply.status(201).send(await service.addCategory(req.params.token, ((req.body ?? {}) as Body).name)),
    );

    app.post<TokenParams>("/g/:token/items", async (req, reply) => {
      const r = await service.addItem(req.params.token, (req.body ?? {}) as Body);
      return reply.status(r.result === "created" ? 201 : 200).send(r);
    });
    app.patch<ItemParams>("/g/:token/items/:id", async (req) =>
      service.editItem(req.params.token, req.params.id, (req.body ?? {}) as Body),
    );
    app.post<ItemParams>("/g/:token/items/:id/purchase", async (req) =>
      service.setPurchased(req.params.token, req.params.id, true, ((req.body ?? {}) as Body).ts),
    );
    app.post<ItemParams>("/g/:token/items/:id/restore", async (req) =>
      service.setPurchased(req.params.token, req.params.id, false, ((req.body ?? {}) as Body).ts),
    );
    app.delete<ItemParams>("/g/:token/items/:id", async (req, reply) => {
      await service.deleteItem(req.params.token, req.params.id, ((req.body ?? {}) as Body).ts);
      return reply.status(204).send();
    });
    app.post<TokenParams>("/g/:token/purchased/clear", async (req) => service.clearPurchased(req.params.token));
  });

  return app;
}
