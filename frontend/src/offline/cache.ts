import type { Snapshot } from "../types";
import type { Op } from "./ops";

export interface Persisted {
  v: 1;
  server: Snapshot | null;
  outbox: Op[];
}

export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const key = (token: string) => `shoplist.cache.${token}`;

export function loadCache(kv: KV, token: string): Persisted {
  try {
    const p = JSON.parse(kv.getItem(key(token)) ?? "null") as Persisted | null;
    if (p && p.v === 1 && Array.isArray(p.outbox)) return p;
  } catch {
    /* corrupt or unavailable: start empty */
  }
  return { v: 1, server: null, outbox: [] };
}

export function saveCache(kv: KV, token: string, p: Persisted) {
  try {
    kv.setItem(key(token), JSON.stringify(p));
  } catch {
    /* quota or private mode: keep working in memory */
  }
}

export function clearCache(kv: KV, token: string) {
  try {
    kv.removeItem(key(token));
  } catch {
    /* ignore */
  }
}
