import type { ScanSuggestion } from "./scan";
import type { AddResult, Item, Snapshot } from "./types";

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:3000";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network");
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "error");
  return data as T;
}

const g = (token: string) => `/g/${token}`;

export const api = {
  createGroup: (name: string, displayName: string) => request<{ id: string; name: string; token: string }>("POST", "/groups", { name, displayName }),
  getGroup: (token: string, displayName: string) => request<Snapshot>("GET", `${g(token)}?displayName=${encodeURIComponent(displayName)}`),
  deleteGroup: (token: string, displayName: string) => request<void>("DELETE", g(token), { displayName }),
  /** Creator only. Returns the new secret token; the old link stops working at once. */
  rotateLink: (token: string, displayName: string) => request<{ token: string }>("POST", `${g(token)}/rotate-link`, { displayName }),
  addCategory: (token: string, name: string) => request<{ name: string }>("POST", `${g(token)}/categories`, { name }),
  addItem: (token: string, body: { id?: string; ts?: number; name: string; quantity: number | null; category?: string; displayName: string }) => request<AddResult>("POST", `${g(token)}/items`, body),
  editItem: (token: string, id: string, body: { ts?: number; name?: string; category?: string; quantity?: number | null; baseQuantity?: number | null }) => request<Item>("PATCH", `${g(token)}/items/${id}`, body),
  purchase: (token: string, id: string, ts?: number) => request<Item>("POST", `${g(token)}/items/${id}/purchase`, ts ? { ts } : {}),
  restore: (token: string, id: string, ts?: number) => request<Item>("POST", `${g(token)}/items/${id}/restore`, ts ? { ts } : {}),
  deleteItem: (token: string, id: string) => request<void>("DELETE", `${g(token)}/items/${id}`),
  /** Sends one (already shrunk) photo; returns suggestions only, nothing is added to the group. */
  scan: (token: string, image: { mediaType: string; data: string }) => request<{ items: ScanSuggestion[] }>("POST", `${g(token)}/scan`, { mediaType: image.mediaType, image: image.data }),
  clearPurchased: (token: string) => request<{ deleted: number }>("POST", `${g(token)}/purchased/clear`, {}),
};
