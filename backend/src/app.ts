import cors from "@fastify/cors";
import Fastify from "fastify";
import type { Service } from "./service.js";
import { HttpError } from "./types.js";

type Body = Record<string, unknown>;

/** The group token is a bearer secret and the query string may hold a display name: never log them. */
export function redactUrl(url: string): string {
  return url.split("?")[0]!.replace(/^\/g\/[^/]+/, "/g/[token]");
}

const BODY_LIMIT = 32 * 1024;

export function buildApp(service: Service, opts: { allowedOrigins?: string[]; logger?: boolean; logStream?: { write(msg: string): void } } = {}) {
  const app = Fastify({
    bodyLimit: BODY_LIMIT,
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

  // Fastify's default 404 handler logs the raw URL (including the group token); answer without logging it.
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: "not_found" }));

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code });
    // Malformed JSON, oversized body, wrong content type, etc. are client errors, not server errors.
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.status(status).send({ error: status === 413 ? "payload_too_large" : "bad_request" });
    app.log.error(err);
    return reply.status(500).send({ error: "internal_error" });
  });

  const env = () => process.env.APP_ENV ?? process.env.RAILWAY_ENVIRONMENT_NAME ?? "local";
  app.get("/health", async () => ({ status: "ok", env: env() }));

  app.post("/groups", async (req, reply) => {
    const b = (req.body ?? {}) as Body;
    return reply.status(201).send(await service.createGroup(b.name, b.displayName));
  });

  type TokenParams = { Params: { token: string } };
  type ItemParams = { Params: { token: string; id: string } };

  app.get<TokenParams & { Querystring: { displayName?: string } }>("/g/:token", async (req) =>
    service.snapshot(req.params.token, req.query.displayName),
  );
  app.delete<TokenParams>("/g/:token", async (req, reply) => {
    await service.deleteGroup(req.params.token, ((req.body ?? {}) as Body).displayName);
    return reply.status(204).send();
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

  return app;
}
