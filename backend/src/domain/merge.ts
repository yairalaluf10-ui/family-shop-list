import { maxQuantity, type Quantity } from "./normalize.js";

/** Server-side state of one item, with a last-write clock per field. */
export interface ItemState {
  name: string;
  quantity: Quantity;
  category: string;
  purchased: boolean;
  deletedAt: number | null;
  nameTs: number;
  categoryTs: number;
  purchasedTs: number;
}

/** A change made by a client (possibly offline). `ts` is when the user made it. */
export interface ItemChange {
  ts: number;
  name?: string;
  category?: string;
  purchased?: boolean;
  deleted?: boolean;
  /** New quantity, plus the quantity the client saw when it edited (to detect a real conflict). */
  quantity?: Quantity;
  baseQuantity?: Quantity;
}

/**
 * Conflict rules:
 *  - delete wins over any edit (a deleted item is never resurrected by a change);
 *  - name / category / purchased: last change wins (by ts, ties go to the incoming change);
 *  - quantity: if the client edited from the value the server still has, apply it (a normal edit,
 *    including lowering it); if the server value moved meanwhile (concurrent edit), keep the larger.
 */
export function applyChange(state: ItemState, change: ItemChange): ItemState {
  if (state.deletedAt !== null) return state;

  if (change.deleted) return { ...state, deletedAt: change.ts };

  const next = { ...state };

  if (change.name !== undefined && change.ts >= state.nameTs) {
    next.name = change.name;
    next.nameTs = change.ts;
  }
  if (change.category !== undefined && change.ts >= state.categoryTs) {
    next.category = change.category;
    next.categoryTs = change.ts;
  }
  if (change.purchased !== undefined && change.ts >= state.purchasedTs) {
    next.purchased = change.purchased;
    next.purchasedTs = change.ts;
  }
  if ("quantity" in change) {
    const incoming = change.quantity ?? null;
    const sawCurrent = "baseQuantity" in change && (change.baseQuantity ?? null) === state.quantity;
    next.quantity = sawCurrent ? incoming : maxQuantity(state.quantity, incoming);
  }
  return next;
}
