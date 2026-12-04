import { describe, expect, it } from "vitest";
import { buildApp, redactUrl } from "../src/app.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

const make = (opts: Parameters<typeof buildApp>[1] = {}) =>
  buildApp(createService(new MemoryRepo(), { publish: async () => {} }), opts);
const post = (app: ReturnType<typeof make>, url: string, payload: unknown, raw = false) =>
  app.inject({ method: "POST", url, payload: raw ? (payload as string) : JSON.stringify(payload), headers: { "content-type": "application/json" } });

describe("security hardening", () => {
  it("redacts the group token and query string from logged URLs", () => {
    expect(redactUrl("/g/abc123def/items/42?displayName=Dana")).toBe("/g/[token]/items/42");
    expect(redactUrl("/groups")).toBe("/groups");
    expect(redactUrl("/health")).toBe("/health");
  });

  it("never writes the token or display name to the request log", async () => {
    const lines: string[] = [];
    const app = make({ logger: true, logStream: { write: (m) => void lines.push(m) } });
    const g = JSON.parse((await post(app, "/groups", { name: "G", displayName: "SecretDana" })).body);
    await app.inject({ method: "GET", url: `/g/${g.token}?displayName=SecretDana` });
    await app.inject({ method: "GET", url: `/g/${g.token}/nope` });
    const log = lines.join("");
    expect(log).toContain("/g/[token]");
    expect(log).not.toContain(g.token);
    expect(log).not.toContain("SecretDana");
  });

  it("malformed JSON is a 400, not a 500", async () => {
    const r = await post(make(), "/groups", "{bad", true);
    expect(r.statusCode).toBe(400);
    expect(JSON.parse(r.body).error).toBe("bad_request");
  });

  it("oversized bodies are rejected with 413", async () => {
    const r = await post(make(), "/groups", { name: "x".repeat(100_000), displayName: "a" });
    expect(r.statusCode).toBe(413);
  });

  it("non-UUID item ids are 404 and never reach the repository", async () => {
    const app = make();
    const g = JSON.parse((await post(app, "/groups", { name: "G", displayName: "Dana" })).body);
    for (const id of ["x", "1; drop table items", "../../etc/passwd", "null"]) {
      expect((await app.inject({ method: "DELETE", url: `/g/${g.token}/items/${encodeURIComponent(id)}` })).statusCode).toBe(404);
      expect((await post(app, `/g/${g.token}/items/${encodeURIComponent(id)}/purchase`, {})).statusCode).toBe(404);
    }
  });

  it("caps quantity", async () => {
    const app = make();
    const g = JSON.parse((await post(app, "/groups", { name: "G", displayName: "Dana" })).body);
    const add = (quantity: number) => post(app, `/g/${g.token}/items`, { name: "a", quantity, displayName: "d" });
    expect((await add(1e308)).statusCode).toBe(400);
    expect((await add(1_000_001)).statusCode).toBe(400);
    expect((await add(1_000_000)).statusCode).toBe(201);
  });

  it("error responses never include internal messages", async () => {
    const r = await post(make(), "/groups", "{bad", true);
    expect(r.body).not.toMatch(/stack|at \w+|node_modules|Unexpected token/i);
  });
});
