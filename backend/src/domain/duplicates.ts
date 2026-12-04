import { maxQuantity, normalizeName, type Quantity } from "./normalize.js";

export interface ExistingItem {
  id: string;
  name: string;
  quantity: Quantity;
  purchased: boolean;
  deleted?: boolean;
}

export type AddDecision =
  | { action: "create" }
  /** Identical active item, same quantity: warn only, change nothing. */
  | { action: "warn_exists"; itemId: string }
  /** Identical active item, different quantity: keep the larger one (never sum). */
  | { action: "update_quantity"; itemId: string; quantity: Quantity }
  /** Identical item already purchased: warn and offer to restore it to the active list. */
  | { action: "warn_purchased"; itemId: string; offerRestore: true };

/**
 * Duplicates are identified by name only (trimmed, case-insensitive). Active items take precedence
 * over purchased ones; deleted items are ignored.
 */
export function decideAdd(items: ExistingItem[], incoming: { name: string; quantity: Quantity }): AddDecision {
  const key = normalizeName(incoming.name);
  const matches = items.filter((i) => !i.deleted && normalizeName(i.name) === key);

  const active = matches.find((i) => !i.purchased);
  if (active) {
    const larger = maxQuantity(active.quantity, incoming.quantity);
    return larger === active.quantity
      ? { action: "warn_exists", itemId: active.id }
      : { action: "update_quantity", itemId: active.id, quantity: larger };
  }

  const purchased = matches.find((i) => i.purchased);
  if (purchased) return { action: "warn_purchased", itemId: purchased.id, offerRestore: true };

  return { action: "create" };
}
