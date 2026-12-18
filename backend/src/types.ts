import type { ItemState } from "./domain/merge.js";

export interface Group {
  id: string;
  name: string;
  token: string;
  creatorName: string;
}

export interface Item extends ItemState {
  id: string;
  groupId: string;
  addedBy: string;
}

/** `id` is optional so an offline client can create an item under its own UUID (idempotent replays). */
export type NewItem = Omit<Item, "id"> & { id?: string };

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

/** Storage abstraction: Supabase in production, in-memory in tests. */
export interface Repo {
  createGroup(g: { name: string; creatorName: string }): Promise<Group>;
  getGroupByToken(token: string): Promise<Group | null>;
  deleteGroup(id: string): Promise<void>;
  /** Replaces the group's secret token with a fresh random one (the old link stops working). Items and categories stay. */
  rotateGroupToken(id: string): Promise<Group>;
  listCategories(groupId: string): Promise<string[]>;
  addCategory(groupId: string, name: string): Promise<void>;
  /** Live (not deleted) items only. */
  listItems(groupId: string): Promise<Item[]>;
  /** Includes deleted (tombstoned) items so edit-vs-delete can be resolved. */
  getItem(groupId: string, id: string): Promise<Item | null>;
  /** Throws HttpError(409, "duplicate_name") if a live item with the same normalized name exists. */
  createItem(item: NewItem): Promise<Item>;
  saveItem(item: Item): Promise<Item>;
}

export interface Broadcaster {
  publish(token: string, event: { kind: string; itemId?: string }): Promise<void>;
}
