import { classify } from "../domain/classify.js";
import { decideAdd } from "../domain/duplicates.js";
import { normalizeName } from "../domain/normalize.js";
import type { Item, Snapshot } from "../types";

/** A change made by the user. `ts` is when the user made it (sent to the server for last-write-wins). */
export type OpBody =
  | { type: "add"; itemId: string; name: string; quantity: number | null; category?: string; displayName: string }
  | { type: "edit"; itemId: string; name?: string; category?: string; quantity?: number | null; baseQuantity?: number | null }
  | { type: "purchase"; itemId: string }
  | { type: "restore"; itemId: string }
  | { type: "delete"; itemId: string }
  | { type: "addCategory"; name: string };

export type Op = OpBody & { opId: string; ts: number };

const existing = (items: Item[]) => items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, purchased: i.purchased }));

/** Apply one pending change to a snapshot, optimistically (the server decides the real outcome on replay). */
export function applyOp(s: Snapshot, op: Op): Snapshot {
  switch (op.type) {
    case "add": {
      const d = decideAdd(existing(s.items), { name: op.name, quantity: op.quantity });
      if (d.action === "create")
        return { ...s, items: [...s.items, { id: op.itemId, name: op.name, quantity: op.quantity, category: op.category ?? classify(op.name), purchased: false, addedBy: op.displayName }] };
      if (d.action === "update_quantity") return { ...s, items: s.items.map((i) => (i.id === d.itemId ? { ...i, quantity: d.quantity } : i)) };
      return s;
    }
    case "edit":
      return {
        ...s,
        items: s.items.map((i) =>
          i.id !== op.itemId
            ? i
            : { ...i, ...(op.name !== undefined ? { name: op.name } : {}), ...(op.category !== undefined ? { category: op.category } : {}), ...("quantity" in op ? { quantity: op.quantity ?? null } : {}) },
        ),
      };
    case "purchase":
      return { ...s, items: s.items.map((i) => (i.id === op.itemId ? { ...i, purchased: true } : i)) };
    case "restore":
      return { ...s, items: s.items.map((i) => (i.id === op.itemId ? { ...i, purchased: false } : i)) };
    case "delete":
      return { ...s, items: s.items.filter((i) => i.id !== op.itemId) };
    case "addCategory": {
      const has = s.categories.custom.some((c) => normalizeName(c) === normalizeName(op.name));
      return has ? s : { ...s, categories: { ...s.categories, custom: [...s.categories.custom, op.name] } };
    }
  }
}

/** What the user sees: the last known server state with every pending change applied on top. */
export const foldView = (server: Snapshot, outbox: Op[]): Snapshot => outbox.reduce(applyOp, server);

/** After the server resolved an offline add to an existing item, point the later pending changes at it. */
export function remapItemId(outbox: Op[], from: string, to: string): Op[] {
  return outbox.map((o) => ("itemId" in o && o.itemId === from ? { ...o, itemId: to } : o));
}

export function uuid(): string {
  const c = globalThis.crypto as Crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
