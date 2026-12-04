import cors from "@fastify/cors";
import Fastify from "fastify";
import type { Service } from "./service.js";
import { HttpError } from "./types.js";

type Body = Record<string, unknown>;

export function buildApp(service: Service, opts: { allowedOrigins?: string[]; logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false });

  void app.register(cors, {
    origin: opts.allowedOrigins?.length ? opts.allowedOrigins : true,
    methods: ["GET", "POST", "PATCH", "DELETE"],
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code });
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
