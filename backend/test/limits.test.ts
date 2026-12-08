import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { GROUP_LIMITS } from "../src/domain/limits.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

const noBroadcast = { publish: async () => {} };

describe("rate limiting", () => {
  const make = (limits: { general?: number; createGroup?: number; deleteGroup?: number }, trustProxy?: number) =>
    buildApp(createService(new MemoryRepo(), noBroadcast), { rateLimit: limits, ...(trustProxy ? { trustProxy } : {}) });
  const hit = (app: ReturnType<typeof buildApp>, method: "GET" | "POST" | "DELETE", url: string, opts: { ip?: string; xff?: string; payload?: object } = {}) =>
    app.inject({ method, url, remoteAddress: opts.ip ?? "10.0.0.1", ...(opts.xff ? { headers: { "x-forwarded-for": opts.xff } } : {}), ...(opts.payload ? { payload: opts.payload } : {}) });

  it("is off unless configured (local development and the default test setup)", async () => {
    const app = buildApp(createService(new MemoryRepo(), noBroadcast));
    for (let i = 0; i < 300; i++) expect((await hit(app, "GET", "/health")).statusCode).toBe(200);
  });

  it("limits requests per client IP, answers 429 rate_limited with Retry-After, and leaves other IPs alone", async () => {
    const app = make({ general: 3 });
    for (let i = 0; i < 3; i++) expect((await hit(app, "GET", "/health")).statusCode).toBe(200);
    const blocked = await hit(app, "GET", "/health");
    expect(blocked.statusCode).toBe(429);
    expect(JSON.parse(blocked.body)).toEqual({ error: "rate_limited" });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await hit(app, "GET", "/health", { ip: "10.0.0.2" })).statusCode).toBe(200);
  });

  it("behind one trusted proxy the real client counts, and a spoofed X-Forwarded-For prefix does not help", async () => {
    const app = make({ general: 2 }, 1);
    // the proxy appends the real client address; whatever the client put in front is ignored
    expect((await hit(app, "GET", "/health", { xff: "1.1.1.1, 9.9.9.9" })).statusCode).toBe(200);
    expect((await hit(app, "GET", "/health", { xff: "2.2.2.2, 9.9.9.9" })).statusCode).toBe(200);
    expect((await hit(app, "GET", "/health", { xff: "3.3.3.3, 9.9.9.9" })).statusCode).toBe(429);
    // a different real client behind the same proxy is not affected
    expect((await hit(app, "GET", "/health", { xff: "9.9.9.8" })).statusCode).toBe(200);
  });

  it("limits creating groups per IP", async () => {
    const app = make({ createGroup: 2 });
    const create = (ip?: string) => hit(app, "POST", "/groups", { ...(ip ? { ip } : {}), payload: { name: "G", displayName: "Dana" } });
    expect((await create()).statusCode).toBe(201);
    expect((await create()).statusCode).toBe(201);
    const blocked = await create();
    expect(blocked.statusCode).toBe(429);
    expect(JSON.parse(blocked.body)).toEqual({ error: "rate_limited_long" }); // the hour-long block has its own code
    expect((await create("10.0.0.2")).statusCode).toBe(201);
  });

  it("limits delete-group attempts per group, whichever IP they come from", async () => {
    const app = make({ deleteGroup: 2 });
    const mk = async () => JSON.parse((await hit(app, "POST", "/groups", { payload: { name: "G", displayName: "Dana" } })).body).token as string;
    const a = await mk();
    const b = await mk();
    const del = (t: string, ip: string, who: string) => hit(app, "DELETE", `/g/${t}`, { ip, payload: { displayName: who } });
    expect((await del(a, "10.0.0.1", "guess1")).statusCode).toBe(403);
    expect((await del(a, "10.0.0.2", "guess2")).statusCode).toBe(403);
    const held = await del(a, "10.0.0.3", "Dana");
    expect(held.statusCode).toBe(429); // even the right name is held back for a while
    expect(JSON.parse(held.body)).toEqual({ error: "rate_limited_long" });
    expect((await del(b, "10.0.0.1", "Dana")).statusCode).toBe(204); // other groups are independent
  });
});

describe("rate limiting: delete-group is also limited per IP", () => {
  it("random tokens on the delete route cannot be used to bypass the per-IP limit", async () => {
    const app = buildApp(createService(new MemoryRepo(), noBroadcast), { rateLimit: { general: 3, deleteGroup: 100 } });
    const del = (n: number, ip = "10.0.0.1") => app.inject({ method: "DELETE", url: `/g/${"a".repeat(47)}${n}`, remoteAddress: ip, payload: { displayName: "x" } });
    for (let i = 0; i < 3; i++) expect((await del(i)).statusCode).toBe(404);
    expect((await del(3)).statusCode).toBe(429);
    expect((await del(4, "10.0.0.2")).statusCode).toBe(404); // another client is not affected
  });
});

describe("group size caps", () => {
  const setup = async (limits = { items: 3, categories: 2 }) => {
    const app = buildApp(createService(new MemoryRepo(), noBroadcast, Date.now, limits));
    const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => {
      const res = await app.inject({ method, url, payload });
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
    };
    const { body } = await call("POST", "/groups", { name: "G", displayName: "Dana" });
    const t = body.token as string;
    return {
      add: (name: string, extra: object = {}) => call("POST", `/g/${t}/items`, { name, displayName: "Dana", ...extra }),
      cat: (name: string) => call("POST", `/g/${t}/categories`, { name }),
      call,
      t,
    };
  };

  it("defaults are 500 items and 50 custom categories", () => {
    expect(GROUP_LIMITS).toEqual({ items: 500, categories: 50 });
  });

  it("refuses a new item past the cap (purchased items count), but still allows merges, edits, purchases and deletes", async () => {
    const { add, call, t } = await setup();
    const milk = (await add("Milk", { quantity: 1 })).body.item.id as string;
    await add("Bread");
    await add("Eggs");
    await call("POST", `/g/${t}/items/${milk}/purchase`, {});
    const full = await add("Cheese");
    expect(full.status).toBe(409);
    expect(full.body).toEqual({ error: "item_limit" });

    expect((await add("bread")).body.result).toBe("already_exists"); // duplicate warning is not blocked
    expect((await add("Eggs", { quantity: 4 })).body.result).toBe("quantity_updated"); // merge is not blocked
    expect((await call("PATCH", `/g/${t}/items/${milk}`, { name: "Milk 3%" })).status).toBe(200);
    expect((await call("POST", `/g/${t}/items/${milk}/restore`, {})).status).toBe(200);

    expect((await call("DELETE", `/g/${t}/items/${milk}`, {})).status).toBe(204); // deleting frees a place
    expect((await add("Cheese")).status).toBe(201);
    expect((await add("Butter")).status).toBe(409);
  });

  it("replaying an already accepted offline add still succeeds when the group is full", async () => {
    const { add } = await setup({ items: 1, categories: 2 });
    const id = crypto.randomUUID();
    expect((await add("Milk", { id })).status).toBe(201);
    const replay = await add("Milk", { id });
    expect(replay.status).toBe(201);
    expect(replay.body.result).toBe("created");
  });

  it("refuses a new custom category past the cap, but an existing one is still accepted", async () => {
    const { cat } = await setup();
    expect((await cat("Pets")).status).toBe(201);
    expect((await cat("Garden")).status).toBe(201);
    const full = await cat("Toys");
    expect(full.status).toBe(409);
    expect(full.body).toEqual({ error: "category_limit" });
    expect((await cat(" pets ")).status).toBe(201); // already there (normalized): nothing new is created
  });
});
