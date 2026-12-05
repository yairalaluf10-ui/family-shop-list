import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createService } from "../src/service.js";
import { MemoryRepo } from "../src/store/memory.js";

let clock = 5_000_000;
let app: ReturnType<typeof buildApp>;
let token: string;

const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const add = (body: object) => call("POST", `/g/${token}/items`, { displayName: "Dana", ...body });
const snap = async () => (await call("GET", `/g/${token}`)).body;

beforeEach(async () => {
  clock = 5_000_000;
  app = buildApp(createService(new MemoryRepo(), { publish: async () => {} }, () => clock));
  token = (await call("POST", "/groups", { name: "G", displayName: "Dana" })).body.token;
});

describe("offline replay support", () => {
  it("creates an item under the client's id, so later offline edits can target it", async () => {
    const id = randomUUID();
    const r = await add({ id, name: "Milk", quantity: 2 });
    expect(r.status).toBe(201);
    expect(r.body.item.id).toBe(id);
    expect((await call("PATCH", `/g/${token}/items/${id}`, { quantity: 4, baseQuantity: 2 })).body.quantity).toBe(4);
  });

  it("replaying the same create is idempotent (no duplicate, same item)", async () => {
    const id = randomUUID();
    await add({ id, name: "Milk", quantity: 2 });
    const again = await add({ id, name: "Milk", quantity: 2 });
    expect(again.body).toMatchObject({ result: "created", item: { id } });
    expect((await snap()).items).toHaveLength(1);
  });

  it("replaying a create for an item deleted in the meantime reports 'gone' (deletion wins)", async () => {
    const id = randomUUID();
    await add({ id, name: "Milk" });
    await call("DELETE", `/g/${token}/items/${id}`);
    const again = await add({ id, name: "Milk" });
    expect(again.body).toEqual({ result: "gone", itemId: id });
    expect((await snap()).items).toHaveLength(0);
  });

  it("a create whose name matches an existing item resolves by the duplicate rules, not as a new item", async () => {
    await add({ name: "Milk", quantity: 2 });
    const r = await add({ id: randomUUID(), name: "milk", quantity: 5 });
    expect(r.body.result).toBe("quantity_updated");
    expect((await snap()).items).toHaveLength(1);
    expect((await snap()).items[0].quantity).toBe(5);
  });

  it("rejects a malformed client id", async () => {
    for (const id of ["x", 5, "../../etc", "1234"]) expect((await add({ id, name: "Milk" })).status).toBe(400);
  });

  it("an id that belongs to another group is not reused or revealed", async () => {
    const other = (await call("POST", "/groups", { name: "Other", displayName: "Eve" })).body.token;
    const id = randomUUID();
    await call("POST", `/g/${other}/items`, { id, name: "Secret item", displayName: "Eve" });
    const r = await add({ id, name: "Mine" });
    expect(r.status).toBe(409);
    expect(JSON.stringify(await snap())).not.toContain("Secret item");
  });

  it("uses the client's timestamp (clamped to server time) so older offline changes lose to newer ones", async () => {
    const id = randomUUID();
    await add({ id, name: "Milk", ts: clock - 60_000 }); // created offline a minute ago
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Oat milk", ts: clock - 30_000 });
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Soy milk", ts: clock - 45_000 }); // older, arrives late
    expect((await snap()).items[0].name).toBe("Oat milk");
    // a future timestamp cannot be used to win forever
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Future", ts: clock + 10 ** 12 });
    clock += 1;
    await call("PATCH", `/g/${token}/items/${id}`, { name: "Now" });
    expect((await snap()).items[0].name).toBe("Now");
  });

  it("an offline sequence replayed in order ends in the expected state", async () => {
    const id = randomUUID();
    await add({ id, name: "Bread", quantity: 1, ts: clock - 5000 });
    await call("PATCH", `/g/${token}/items/${id}`, { quantity: 3, baseQuantity: 1, ts: clock - 4000 });
    await call("POST", `/g/${token}/items/${id}/purchase`, { ts: clock - 3000 });
    await call("POST", `/g/${token}/items/${id}/restore`, { ts: clock - 2000 });
    const item = (await snap()).items[0];
    expect(item).toMatchObject({ name: "Bread", quantity: 3, purchased: false });
  });
});
