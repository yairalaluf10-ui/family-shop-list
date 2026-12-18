import { randomBytes, randomUUID } from "node:crypto";
import { normalizeName } from "../domain/normalize.js";
import { HttpError, type Group, type Item, type NewItem, type Repo } from "../types.js";

/** In-memory Repo used by tests (mirrors the unique-live-name constraint and cascade delete). */
export class MemoryRepo implements Repo {
  groups = new Map<string, Group>();
  categories = new Map<string, string[]>();
  items = new Map<string, Item>();

  async createGroup(g: { name: string; creatorName: string }) {
    const group: Group = { id: randomUUID(), token: randomBytes(24).toString("hex"), name: g.name, creatorName: g.creatorName };
    this.groups.set(group.id, group);
    return group;
  }
  async getGroupByToken(token: string) {
    return [...this.groups.values()].find((g) => g.token === token) ?? null;
  }
  async rotateGroupToken(id: string) {
    const g = this.groups.get(id);
    if (!g) throw new HttpError(404, "group_not_found");
    const next: Group = { ...g, token: randomBytes(24).toString("hex") };
    this.groups.set(id, next);
    return next;
  }
  async deleteGroup(id: string) {
    this.groups.delete(id);
    this.categories.delete(id);
    for (const [k, i] of this.items) if (i.groupId === id) this.items.delete(k);
  }
  async listCategories(groupId: string) {
    return this.categories.get(groupId) ?? [];
  }
  async addCategory(groupId: string, name: string) {
    const list = this.categories.get(groupId) ?? [];
    if (!list.some((c) => normalizeName(c) === normalizeName(name))) list.push(name);
    this.categories.set(groupId, list);
  }
  async listItems(groupId: string) {
    return [...this.items.values()].filter((i) => i.groupId === groupId && i.deletedAt === null);
  }
  async getItem(groupId: string, id: string) {
    const i = this.items.get(id);
    return i && i.groupId === groupId ? { ...i } : null;
  }
  private assertUnique(item: Item | NewItem, selfId?: string) {
    if (item.deletedAt !== null) return;
    const key = normalizeName(item.name);
    const clash = [...this.items.values()].some(
      (i) => i.id !== selfId && i.groupId === item.groupId && i.deletedAt === null && normalizeName(i.name) === key,
    );
    if (clash) throw new HttpError(409, "duplicate_name");
  }
  async createItem(n: NewItem) {
    this.assertUnique(n);
    const item: Item = { ...n, id: n.id ?? randomUUID() };
    if (this.items.has(item.id)) throw new HttpError(409, "id_conflict");
    this.items.set(item.id, item);
    return { ...item };
  }
  async saveItem(item: Item) {
    this.assertUnique(item, item.id);
    this.items.set(item.id, { ...item });
    return { ...item };
  }
}
