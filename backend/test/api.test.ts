import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

let clock = 1_000_000;
let events: { token: string; kind: string }[];
let app: ReturnType<typeof buildApp>;
let repo: MemoryRepo;
let token: string;

const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const add = (name: string, extra: object = {}, displayName = "Dana") => call("POST", `/g/${token}/items`, { name, displayName, ...extra });
const snap = async (displayName?: string) => (await call("GET", `/g/${token}${displayName ? `?displayName=${displayName}` : ""}`)).body;

beforeEach(async () => {
  clock = 1_000_000;
  events = [];
  repo = new MemoryRepo();
  app = buildApp(createService(repo, { publish: async (t, e) => void events.push({ token: t, kind: e.kind }) }, () => clock));
  const r = await call("POST", "/groups", { name: "Family", displayName: "Dana" });
  token = r.body.token;
});

describe("groups", () => {
  it("requires a group name and a display name", async () => {
    expect((await call("POST", "/groups", { name: "  ", displayName: "Dana" })).status).toBe(400);
    expect((await call("POST", "/groups", { name: "X" })).status).toBe(400);
  });
  it("creates a permanent secret link token and lets anyone with it join (no auth)", async () => {
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    const s = await snap("Someone Else");
    expect(s.group.name).toBe("Family");
    expect(s.isCreator).toBe(false);
  });
  it("does not expose a member list or the creator's name", async () => {
    await add("Milk", {}, "Ron");
    const raw = JSON.stringify(await snap());
    expect(raw).not.toContain("members");
    expect(raw).not.toContain("creator");
  });
  it("unknown token -> 404", async () => {
    expect((await call("GET", "/g/nope")).status).toBe(404);
  });
});

describe("permissions", () => {
  it("any member can add, edit, purchase, restore and delete any item", async () => {
    const id = (await add("Milk", { quantity: 1 }, "Dana")).body.item.id;
    expect((await call("PATCH", `/g/${token}/items/${id}`, { name: "Oat milk" })).status).toBe(200);
    expect((await call("POST", `/g/${token}/items/${id}/purchase`)).status).toBe(200);
    expect((await call("POST", `/g/${token}/items/${id}/restore`)).status).toBe(200);
    expect((await call("DELETE", `/g/${token}/items/${id}`)).status).toBe(204);
  });
  it("only the creator can delete the group (by display name)", async () => {
    expect((await call("DELETE", `/g/${token}`, { displayName: "Ron" })).status).toBe(403);
    expect((await call("DELETE", `/g/${token}`, {})).status).toBe(400);
    expect((await snap()).group.name).toBe("Family");
    expect((await call("DELETE", `/g/${token}`, { displayName: "  dana " })).status).toBe(204);
  });
  it("isCreator is true only for the creator's display name", async () => {
    expect((await snap("Dana")).isCreator).toBe(true);
    expect((await snap("Ron")).isCreator).toBe(false);
  });
});

describe("group deletion", () => {
  it("permanently deletes the list and invalidates the link", async () => {
    await add("Milk");
    await add("Bread");
    await call("DELETE", `/g/${token}`, { displayName: "Dana" });
    expect((await call("GET", `/g/${token}`)).status).toBe(404);
    expect((await add("Eggs")).status).toBe(404);
    expect(repo.items.size).toBe(0);
    expect(repo.groups.size).toBe(0);
    expect(events.at(-1)?.kind).toBe("group_deleted");
  });
});

describe("items and duplicates", () => {
  it("requires a name; quantity must be a number", async () => {
    expect((await add("  ")).status).toBe(400);
    expect((await add("Milk", { quantity: "abc" })).status).toBe(400);
    expect((await add("Milk", { quantity: -2 })).status).toBe(400);
  });
  it("same name and quantity -> warning, nothing changes", async () => {
    await add("Milk", { quantity: 2 });
    const r = await add("  MILK ", { quantity: 2 });
    expect(r.status).toBe(200);
    expect(r.body.result).toBe("already_exists");
    expect((await snap()).items).toHaveLength(1);
  });
  it("different quantity -> keeps the larger, never sums", async () => {
    await add("Milk", { quantity: 2 });
    expect((await add("milk", { quantity: 5 })).body.result).toBe("quantity_updated");
    expect((await snap()).items[0].quantity).toBe(5);
    expect((await add("milk", { quantity: 3 })).body.result).toBe("already_exists");
    expect((await snap()).items[0].quantity).toBe(5);
  });
  it("already purchased -> warning with restore offer; restore returns it to the active list", async () => {
    const id = (await add("Milk")).body.item.id;
    await call("POST", `/g/${token}/items/${id}/purchase`);
    const r = await add("milk");
    expect(r.body).toMatchObject({ result: "already_purchased", itemId: id, offerRestore: true });
    await call("POST", `/g/${token}/items/${id}/restore`);
    expect((await snap()).items[0].purchased).toBe(false);
  });
  it("renaming to a name that already exists is rejected", async () => {
    await add("Milk");
    const id = (await add("Bread")).body.item.id;
    expect((await call("PATCH", `/g/${token}/items/${id}`, { name: "milk" })).status).toBe(409);
  });
  it("shows who added active items, but not on purchased items", async () => {
    const id = (await add("Milk", {}, "Ron")).body.item.id;
    expect((await snap()).items[0].addedBy).toBe("Ron");
    await call("POST", `/g/${token}/items/${id}/purchase`);
    expect((await snap()).items[0]).not.toHaveProperty("addedBy");
  });
  it("delete all purchased with one action", async () => {
    const a = (await add("Milk")).body.item.id;
    const b = (await add("Bread")).body.item.id;
    await add("Eggs");
    await call("POST", `/g/${token}/items/${a}/purchase`);
    await call("POST", `/g/${token}/items/${b}/purchase`);
    expect((await call("POST", `/g/${token}/purchased/clear`)).body.deleted).toBe(2);
    expect((await snap()).items.map((i: { name: string }) => i.name)).toEqual(["Eggs"]);
  });
  it("a deleted name can be added again", async () => {
    const id = (await add("Milk")).body.item.id;
    await call("DELETE", `/g/${token}/items/${id}`);
    expect((await add("Milk")).body.result).toBe("created");
  });
});

describe("categories", () => {
  it("auto-assigns, falls back to Other, and is manually editable", async () => {
    expect((await add("חלב")).body.item.category).toBe("dairy");
    const x = (await add("xyzzy")).body.item;
    expect(x.category).toBe("other");
    expect((await call("PATCH", `/g/${token}/items/${x.id}`, { category: "pantry" })).body.category).toBe("pantry");
  });
  it("a custom category is available to all members of that group only", async () => {
    await call("POST", `/g/${token}/categories`, { name: "Pet supplies" });
    expect((await snap("Ron")).categories.custom).toContain("Pet supplies");
    expect((await add("Dog food", { category: "Pet supplies" }, "Ron")).body.item.category).toBe("Pet supplies");
    const other = (await call("POST", "/groups", { name: "Other group", displayName: "Eve" })).body.token;
    expect((await call("GET", `/g/${other}`)).body.categories.custom).toEqual([]);
    expect((await call("POST", `/g/${other}/items`, { name: "Dog food", displayName: "Eve", category: "Pet supplies" })).status).toBe(400);
  });
  it("rejects unknown categories and duplicate predefined names", async () => {
    expect((await add("Milk", { category: "nope" })).status).toBe(400);
    expect((await call("POST", `/g/${token}/categories`, { name: "אחר" })).status).toBe(409);
  });
});

describe("synchronization conflicts (as replayed from offline clients)", () => {
  it("edit vs delete: deletion wins, in either order", async () => {
    const id = (await add("Milk")).body.item.id;
    clock += 1000;
    await call("DELETE", `/g/${token}/items/${id}`);
    const edit = await call("PATCH", `/g/${token}/items/${id}`, { name: "Zombie", ts: clock + 10 });
    expect(edit.status).toBe(410);
    expect((await snap()).items).toHaveLength(0);
    // a delete replayed after an edit also wins
    const id2 = (await add("Bread")).body.item.id;
    await call("PATCH", `/g/${token}/items/${id2}`, { name: "Rye bread" });
    await call("DELETE", `/g/${token}/items/${id2}`, { ts: clock - 500 });
    expect((await snap()).items).toHaveLength(0);
  });
  it("name: last change wins even when the older one arrives later", async () => {
    const id = (await add("Milk")).body.item.id;
    clock += 10_000;
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Newer", ts: clock });
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Older", ts: clock - 5_000 }); // offline edit, synced late
    expect((await snap()).items[0].name).toBe("Newer");
  });
  it("category: last change wins", async () => {
    const id = (await add("Milk")).body.item.id;
    clock += 10_000;
    await call("PATCH", `/g/${token}/items/${id}`, { category: "drinks", ts: clock });
    await call("PATCH", `/g/${token}/items/${id}`, { category: "pantry", ts: clock - 5_000 });
    expect((await snap()).items[0].category).toBe("drinks");
  });
  it("quantity: concurrent edits keep the larger; a plain edit can lower it", async () => {
    const id = (await add("Milk", { quantity: 2 })).body.item.id;
    await call("PATCH", `/g/${token}/items/${id}`, { quantity: 5, baseQuantity: 2 }); // member A
    await call("PATCH", `/g/${token}/items/${id}`, { quantity: 3, baseQuantity: 2 }); // member B saw 2 -> conflict
    expect((await snap()).items[0].quantity).toBe(5);
    await call("PATCH", `/g/${token}/items/${id}`, { quantity: 1, baseQuantity: 5 }); // saw current value -> normal edit
    expect((await snap()).items[0].quantity).toBe(1);
  });
  it("client timestamps from the future are clamped to server time", async () => {
    const id = (await add("Milk")).body.item.id;
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Future", ts: clock + 10 ** 12 });
    clock += 1;
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Now" });
    expect((await snap()).items[0].name).toBe("Now");
  });
  it("deleting an already-deleted item is idempotent", async () => {
    const id = (await add("Milk")).body.item.id;
    expect((await call("DELETE", `/g/${token}/items/${id}`)).status).toBe(204);
    expect((await call("DELETE", `/g/${token}/items/${id}`)).status).toBe(204);
  });
});

describe("realtime", () => {
  it("broadcasts a change event on the group's channel for every mutation", async () => {
    const id = (await add("Milk")).body.item.id;
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Oat milk" });
    await call("POST", `/g/${token}/items/${id}/purchase`);
    await call("DELETE", `/g/${token}/items/${id}`);
    expect(events.map((e) => e.kind)).toEqual(["item_added", "item_updated", "item_updated", "item_deleted"]);
    expect(new Set(events.map((e) => e.token))).toEqual(new Set([token]));
  });
  it("does not broadcast when nothing changed (duplicate warning)", async () => {
    await add("Milk", { quantity: 2 });
    events.length = 0;
    await add("milk", { quantity: 2 });
    expect(events).toHaveLength(0);
  });
});
