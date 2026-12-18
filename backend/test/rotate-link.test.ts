import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

let events: { token: string; kind: string }[];
let app: ReturnType<typeof buildApp>;
let token: string;

const call = async (method: "GET" | "POST" | "DELETE", url: string, payload?: object) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeEach(async () => {
  events = [];
  app = buildApp(createService(new MemoryRepo(), { publish: async (t, e) => void events.push({ token: t, kind: e.kind }) }));
  token = (await call("POST", "/groups", { name: "Family", displayName: "Dana" })).body.token;
});

describe("rotate the group link", () => {
  it("the creator gets a new token; the old link is dead; the new one shows the same group, items and categories", async () => {
    await call("POST", `/g/${token}/items`, { name: "Milk", quantity: 2, displayName: "Dana" });
    await call("POST", `/g/${token}/categories`, { name: "Pets" });
    const r = await call("POST", `/g/${token}/rotate-link`, { displayName: "Dana" });
    expect(r.status).toBe(200);
    expect(r.body.token).toMatch(/^[0-9a-f]{48}$/);
    expect(r.body.token).not.toBe(token);
    expect((await call("GET", `/g/${token}`)).status).toBe(404);
    expect((await call("POST", `/g/${token}/items`, { name: "Eggs", displayName: "Dana" })).status).toBe(404);
    const s = (await call("GET", `/g/${r.body.token}?displayName=Dana`)).body;
    expect(s.group.name).toBe("Family");
    expect(s.isCreator).toBe(true);
    expect(s.items.map((i: { name: string }) => i.name)).toEqual(["Milk"]);
    expect(s.categories.custom).toContain("Pets");
  });
  it("only the creator may rotate it (display name, like deleting); a wrong or missing name changes nothing", async () => {
    expect((await call("POST", `/g/${token}/rotate-link`, { displayName: "Ron" })).status).toBe(403);
    expect((await call("POST", `/g/${token}/rotate-link`, {})).status).toBe(400);
    expect((await call("GET", `/g/${token}`)).status).toBe(200);
    expect((await call("POST", `/g/${token}/rotate-link`, { displayName: "  dana " })).status).toBe(200);
  });
  it("an unknown or already replaced link answers 404, and the new link can be replaced again", async () => {
    expect((await call("POST", `/g/${"a".repeat(48)}/rotate-link`, { displayName: "Dana" })).status).toBe(404);
    const t2 = (await call("POST", `/g/${token}/rotate-link`, { displayName: "Dana" })).body.token;
    expect((await call("POST", `/g/${token}/rotate-link`, { displayName: "Dana" })).status).toBe(404);
    const t3 = (await call("POST", `/g/${t2}/rotate-link`, { displayName: "Dana" })).body.token;
    expect(new Set([token, t2, t3]).size).toBe(3);
  });
  it("tells the members on the old channel,", async () => {
    await call("POST", `/g/${token}/rotate-link`, { displayName: "Dana" });
    expect(events).toContainEqual({ token, kind: "link_changed" });
  });
  it("can be deleted afterwards with the new link only", async () => {
    const t2 = (await call("POST", `/g/${token}/rotate-link`, { displayName: "Dana" })).body.token;
    expect((await call("DELETE", `/g/${token}`, { displayName: "Dana" })).status).toBe(404);
    expect((await call("DELETE", `/g/${t2}`, { displayName: "Dana" })).status).toBe(204);
  });
});

describe("rotate-link attempts are limited per link, like deleting", () => {
  it("holds back repeated wrong guesses with rate_limited_long", async () => {
    const limited = buildApp(createService(new MemoryRepo(), { publish: async () => {} }), { rateLimit: { deleteGroup: 2 } });
    const post = (url: string, payload: object) => limited.inject({ method: "POST", url, payload });
    const t = JSON.parse((await post("/groups", { name: "G", displayName: "Dana" })).body).token;
    expect((await post(`/g/${t}/rotate-link`, { displayName: "x1" })).statusCode).toBe(403);
    expect((await post(`/g/${t}/rotate-link`, { displayName: "x2" })).statusCode).toBe(403);
    const held = await post(`/g/${t}/rotate-link`, { displayName: "Dana" });
    expect(held.statusCode).toBe(429);
    expect(JSON.parse(held.body)).toEqual({ error: "rate_limited_long" });
  });
});
