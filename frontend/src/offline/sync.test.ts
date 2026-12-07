import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyOp, foldView, type Op } from "./ops";
import { GroupSync, type NoticeKind } from "./sync";
import { apiRemote } from "./remote";
import type { KV } from "./cache";
import type { Snapshot } from "../types";

const hasBackend = existsSync(new URL("../../../backend/src/app.ts", import.meta.url));

const memKV = (): KV & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

describe("pure op folding", () => {
  const base: Snapshot = { group: { name: "G" }, isCreator: true, categories: { predefined: [], custom: [] }, items: [] };
  const op = (o: object) => ({ opId: "x", ts: 1, ...o }) as Op;

  it("applies add with duplicate rules, then purchase/edit/delete", () => {
    let s = applyOp(base, op({ type: "add", itemId: "a", name: "Milk", quantity: 2, displayName: "D" }));
    expect(s.items).toHaveLength(1);
    s = applyOp(s, op({ type: "add", itemId: "b", name: " milk ", quantity: 5, displayName: "D" }));
    expect(s.items).toHaveLength(1);
    expect(s.items[0]!.quantity).toBe(5);
    s = applyOp(s, op({ type: "add", itemId: "c", name: "MILK", quantity: 3, displayName: "D" }));
    expect(s.items[0]!.quantity).toBe(5); // never summed, never lowered
    s = applyOp(s, op({ type: "purchase", itemId: "a" }));
    expect(s.items[0]!.purchased).toBe(true);
    s = applyOp(s, op({ type: "delete", itemId: "a" }));
    expect(s.items).toHaveLength(0);
  });

  it("foldView leaves the server snapshot untouched", () => {
    const out = foldView(base, [op({ type: "add", itemId: "a", name: "Milk", quantity: null, displayName: "D" })]);
    expect(out.items).toHaveLength(1);
    expect(base.items).toHaveLength(0);
  });
});

describe.skipIf(!hasBackend)("offline sync against the real backend", () => {
  let app: Awaited<ReturnType<typeof boot>>["app"];
  let token: string;
  let online: { v: boolean };

  async function boot() {
    const { buildApp } = await import("../../../backend/src/app.js");
    const { createService } = await import("../../../backend/src/service.js");
    const { MemoryRepo } = await import("../../../backend/src/store/memory.js");
    return { app: buildApp(createService(new MemoryRepo(), { publish: async () => {} })) };
  }

  beforeEach(async () => {
    ({ app } = await boot());
    online = { v: true };
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (!online.v) throw new TypeError("offline");
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const res = await app.inject({ method: (init?.method ?? "GET") as "GET", url: path, payload: init?.body ? JSON.parse(String(init.body)) : undefined, headers: init?.body ? { "content-type": "application/json" } : undefined });
      return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode });
    });
    const r = await app.inject({ method: "POST", url: "/groups", payload: { name: "G", displayName: "Dana" } });
    token = JSON.parse(r.body).token;
  });

  const client = (name: string, kv = memKV(), notices: NoticeKind[] = []) => {
    const s = new GroupSync({ token, kv, remote: apiRemote(token, name), onNotice: (k) => notices.push(k) });
    return { s, kv, notices, view: () => s.getState().view! };
  };
  const names = (c: { view: () => Snapshot }) => c.view().items.map((i) => `${i.name}${i.quantity ?? ""}${i.purchased ? "*" : ""}`).sort();

  it("changes made offline show immediately, survive a reload, and sync on reconnect", async () => {
    const a = client("Dana");
    await a.s.sync();
    online.v = false;
    a.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "Milk", quantity: 2, displayName: "Dana" });
    await a.s.sync();
    expect(a.s.getState()).toMatchObject({ pending: 1, online: false });
    expect(names(a)).toEqual(["Milk2"]);

    const reloaded = client("Dana", a.kv); // app closed and reopened, still offline
    expect(reloaded.s.getState().pending).toBe(1);
    expect(names(reloaded)).toEqual(["Milk2"]);

    online.v = true;
    await reloaded.s.sync();
    expect(reloaded.s.getState()).toMatchObject({ pending: 0, online: true });
    const b = client("Ron");
    await b.s.sync();
    expect(names(b)).toEqual(["Milk2"]);
  });

  it("an item added online never blinks out of the view while it syncs", async () => {
    const a = client("Dana");
    await a.s.sync();
    const seen: string[][] = [];
    a.s.subscribe(() => seen.push(names(a)));
    a.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "Milk", quantity: 2, displayName: "Dana" });
    a.s.enqueue({ type: "purchase", itemId: a.view().items[0]!.id });
    await a.s.sync();
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((v) => v.length === 1)).toBe(true); // present in every state the UI rendered
    expect(seen.at(-1)).toEqual(["Milk2*"]);
    expect(a.s.getState().pending).toBe(0);
    const b = client("Ron");
    await b.s.sync();
    expect(names(b)).toEqual(["Milk2*"]);
  });

  it("an add refused because the group is full is dropped with a 'full' notice, and does not block the queue", async () => {
    const { buildApp } = await import("../../../backend/src/app.js");
    const { createService } = await import("../../../backend/src/service.js");
    const { MemoryRepo } = await import("../../../backend/src/store/memory.js");
    app = buildApp(createService(new MemoryRepo(), { publish: async () => {} }, Date.now, { items: 1, categories: 1 }));
    token = JSON.parse((await app.inject({ method: "POST", url: "/groups", payload: { name: "G", displayName: "Dana" } })).body).token;
    const a = client("Dana");
    await a.s.sync();
    online.v = false;
    a.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "Milk", quantity: null, displayName: "Dana" });
    a.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "Bread", quantity: null, displayName: "Dana" });
    online.v = true;
    await a.s.sync();
    expect(a.notices).toEqual(["full"]);
    expect(a.s.getState().pending).toBe(0);
    expect(names(a)).toEqual(["Milk"]);
  });

  it("a 429 from the server keeps the change queued and retries later", async () => {
    const a = client("Dana");
    await a.s.sync();
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
      init?.method === "POST" ? new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 }) : real(url, init),
    );
    a.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "Milk", quantity: null, displayName: "Dana" });
    await a.s.sync();
    expect(a.s.getState().pending).toBe(1);
    expect(names(a)).toEqual(["Milk"]); // still shown
    vi.stubGlobal("fetch", real);
    await a.s.sync();
    expect(a.s.getState().pending).toBe(0);
    const b = client("Ron");
    await b.s.sync();
    expect(names(b)).toEqual(["Milk"]);
  });

  it("offline-created item can be edited and purchased offline before it ever reached the server", async () => {
    const a = client("Dana");
    await a.s.sync();
    online.v = false;
    const id = crypto.randomUUID();
    a.s.enqueue({ type: "add", itemId: id, name: "Bread", quantity: 1, displayName: "Dana" });
    a.s.enqueue({ type: "edit", itemId: id, quantity: 3, baseQuantity: 1 });
    a.s.enqueue({ type: "purchase", itemId: id });
    await a.s.sync();
    online.v = true;
    await a.s.sync();
    expect(names(a)).toEqual(["Bread3*"]);
  });

  it("concurrent quantity edits keep the larger value (never summed)", async () => {
    const a = client("Dana"), b = client("Ron");
    const id = crypto.randomUUID();
    a.s.enqueue({ type: "add", itemId: id, name: "Milk", quantity: 2, displayName: "Dana" });
    await a.s.sync();
    await b.s.sync();
    online.v = false;
    a.s.enqueue({ type: "edit", itemId: id, quantity: 5, baseQuantity: 2 });
    b.s.enqueue({ type: "edit", itemId: id, quantity: 3, baseQuantity: 2 });
    await Promise.all([a.s.sync(), b.s.sync()]);
    online.v = true;
    await a.s.sync();
    await b.s.sync();
    await a.s.sync();
    expect(names(a)).toEqual(["Milk5"]);
    expect(names(b)).toEqual(["Milk5"]);
  });

  it("name edits are last-write-wins by the time of the user's action, not by arrival order", async () => {
    let t = Date.now() - 100_000;
    const mk = (name: string) => new GroupSync({ token, kv: memKV(), remote: apiRemote(token, name), now: () => t });
    const a = mk("Dana"), b = mk("Ron");
    const id = crypto.randomUUID();
    a.enqueue({ type: "add", itemId: id, name: "Milk", quantity: null, displayName: "Dana" });
    await a.sync();
    await b.sync();
    online.v = false;
    t += 1000;
    a.enqueue({ type: "edit", itemId: id, name: "Oat milk" }); // earlier
    t += 1000;
    b.enqueue({ type: "edit", itemId: id, name: "Soy milk" }); // later
    await Promise.all([a.sync(), b.sync()]);
    online.v = true;
    await b.sync(); // later edit arrives first
    await a.sync(); // earlier edit arrives last and must lose
    await b.sync();
    expect(a.getState().view!.items[0]!.name).toBe("Soy milk");
  });

  it("delete wins over an offline edit, and the user is told", async () => {
    const a = client("Dana"), b = client("Ron");
    const id = crypto.randomUUID();
    a.s.enqueue({ type: "add", itemId: id, name: "Milk", quantity: 1, displayName: "Dana" });
    await a.s.sync();
    await b.s.sync();
    online.v = false;
    b.s.enqueue({ type: "edit", itemId: id, name: "Soy milk" });
    await b.s.sync();
    online.v = true;
    a.s.enqueue({ type: "delete", itemId: id });
    await a.s.sync();
    await b.s.sync();
    expect(b.view().items).toHaveLength(0);
    expect(b.notices).toEqual(["itemGone"]);
    expect(b.s.getState().pending).toBe(0);
  });

  it("an offline add that duplicates an item added meanwhile merges by the duplicate rules", async () => {
    const a = client("Dana"), b = client("Ron");
    await b.s.sync();
    online.v = false;
    b.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "milk", quantity: 4, displayName: "Ron" });
    await b.s.sync();
    online.v = true;
    a.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "Milk", quantity: 2, displayName: "Dana" });
    await a.s.sync();
    await b.s.sync();
    expect(names(b)).toEqual(["Milk4"]);
  });

  it("a group deleted while a member is offline: replay ends in 'gone' and the cache is wiped", async () => {
    const a = client("Dana"), b = client("Ron");
    await b.s.sync();
    online.v = false;
    b.s.enqueue({ type: "add", itemId: crypto.randomUUID(), name: "Milk", quantity: null, displayName: "Ron" });
    await b.s.sync();
    online.v = true;
    await app.inject({ method: "DELETE", url: `/g/${token}`, payload: { displayName: "Dana" } });
    await b.s.sync();
    expect(b.s.getState().gone).toBe(true);
    expect(b.kv.data.size).toBe(0);
    void a;
  });

  it("first load with no network and no cache reports 'failed' (not a blank state), and recovers when online", async () => {
    online.v = false;
    const a = client("Dana");
    await a.s.sync();
    expect(a.s.getState()).toMatchObject({ view: null, failed: true, online: false });
    online.v = true;
    await a.s.sync();
    expect(a.s.getState()).toMatchObject({ failed: false, online: true });
    expect(a.view().group.name).toBe("G");
  });

  it("a change the server rejects is dropped without blocking the rest of the queue", async () => {
    const a = client("Dana");
    const id1 = crypto.randomUUID(), id2 = crypto.randomUUID();
    a.s.enqueue({ type: "add", itemId: id1, name: "Milk", quantity: null, displayName: "Dana" });
    await a.s.sync();
    online.v = false;
    a.s.enqueue({ type: "add", itemId: id2, name: "Bread", quantity: null, displayName: "Dana" });
    a.s.enqueue({ type: "edit", itemId: id2, name: "Milk" }); // name now taken by the other item
    a.s.enqueue({ type: "purchase", itemId: id2 });
    await a.s.sync();
    online.v = true;
    await a.s.sync();
    expect(a.notices).toEqual(["duplicateName"]);
    expect(names(a)).toEqual(["Bread*", "Milk"]);
  });
});
