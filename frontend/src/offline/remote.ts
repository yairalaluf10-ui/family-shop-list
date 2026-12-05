import { api, ApiError } from "../api";
import type { AddResult, Snapshot } from "../types";
import type { Op } from "./ops";

/** The server side of the sync engine (an interface so the engine can be tested with a fake). */
export interface Remote {
  getGroup(): Promise<Snapshot>;
  send(op: Op): Promise<AddResult | void>;
}

export function apiRemote(token: string, displayName: string): Remote {
  return {
    getGroup: () => api.getGroup(token, displayName),
    async send(op) {
      switch (op.type) {
        case "add":
          return api.addItem(token, { id: op.itemId, ts: op.ts, name: op.name, quantity: op.quantity, ...(op.category ? { category: op.category } : {}), displayName: op.displayName });
        case "edit": {
          const { type: _t, itemId, opId: _o, ...rest } = op;
          await api.editItem(token, itemId, rest);
          return;
        }
        case "purchase":
          await api.purchase(token, op.itemId, op.ts);
          return;
        case "restore":
          await api.restore(token, op.itemId, op.ts);
          return;
        case "delete":
          await api.deleteItem(token, op.itemId);
          return;
        case "addCategory":
          try {
            await api.addCategory(token, op.name);
          } catch (e) {
            if (!(e instanceof ApiError && e.status === 409)) throw e; // already exists: same end state
          }
          return;
      }
    },
  };
}
