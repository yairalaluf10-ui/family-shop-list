import type { AiClassifier } from "./aiClassify.js";
import { OTHER, PREDEFINED_CATEGORIES } from "./domain/categories.js";
import { classify } from "./domain/classify.js";
import { decideAdd } from "./domain/duplicates.js";
import { GROUP_LIMITS, type GroupLimits } from "./domain/limits.js";
import { applyChange, type ItemChange } from "./domain/merge.js";
import { cleanName, maxQuantity, normalizeName, parseQuantity, type Quantity } from "./domain/normalize.js";
import { HttpError, type Broadcaster, type Group, type Item, type Repo } from "./types.js";

const LIMITS = { group: 80, display: 40, item: 100, category: 40 };
const MAX_QUANTITY = 1_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new HttpError(400, `${field}_required`);
  const v = cleanName(value);
  if (!v) throw new HttpError(400, `${field}_required`);
  if (v.length > max) throw new HttpError(400, `${field}_too_long`);
  return v;
}

function quantityOf(value: unknown): Quantity {
  const q = parseQuantity(value);
  if (q === undefined) throw new HttpError(400, "invalid_quantity");
  if (q !== null && q > MAX_QUANTITY) throw new HttpError(400, "quantity_too_large");
  return q;
}

/** Public shape of an item. `addedBy` is shown for active items only (per spec). */
export function publicItem(i: Item) {
  return {
    id: i.id,
    name: i.name,
    quantity: i.quantity,
    category: i.category,
    purchased: i.purchased,
    ...(i.purchased ? {} : { addedBy: i.addedBy }),
  };
}

export type AddResult =
  | { result: "created"; item: ReturnType<typeof publicItem> }
  | { result: "already_exists"; itemId: string }
  | { result: "quantity_updated"; item: ReturnType<typeof publicItem> }
  | { result: "already_purchased"; itemId: string; offerRestore: true }
  /** An offline create was replayed for an item that has since been deleted: deletion wins, nothing is added. */
  | { result: "gone"; itemId: string };

export function createService(repo: Repo, broadcaster: Broadcaster, now: () => number = Date.now, limits: GroupLimits = GROUP_LIMITS, aiClassify?: AiClassifier) {
  /** Keyword dictionary first; only a name it does not know ("other") goes to the AI. The AI can only add a better category: any failure keeps "other". */
  async function autoCategory(name: string): Promise<string> {
    const c = classify(name);
    if (c !== OTHER || !aiClassify) return c;
    return (await aiClassify(name).catch(() => null)) ?? OTHER;
  }

  const notify = (g: Group, kind: string, itemId?: string) => broadcaster.publish(g.token, { kind, itemId });

  async function group(token: string): Promise<Group> {
    if (typeof token !== "string" || !token) throw new HttpError(404, "group_not_found");
    const g = await repo.getGroupByToken(token);
    if (!g) throw new HttpError(404, "group_not_found"); // deleted groups invalidate the link
    return g;
  }

  /** Client-supplied timestamps (offline edits) are accepted but never from the future. */
  const stamp = (ts: unknown) => (typeof ts === "number" && Number.isFinite(ts) ? Math.min(ts, now()) : now());

  async function validCategory(g: Group, category: string) {
    const k = normalizeName(category);
    if (PREDEFINED_CATEGORIES.some((c) => c.key === k)) return k;
    const custom = await repo.listCategories(g.id);
    const hit = custom.find((c) => normalizeName(c) === k);
    if (!hit) throw new HttpError(400, "unknown_category");
    return hit;
  }

  /** Item ids come from the URL: reject anything that is not a UUID before it reaches the database. */
  async function findItem(g: Group, id: string): Promise<Item | null> {
    if (typeof id !== "string" || !UUID.test(id)) return null;
    return repo.getItem(g.id, id);
  }

  async function mutableItem(g: Group, id: string): Promise<Item> {
    const item = await findItem(g, id);
    if (!item) throw new HttpError(404, "item_not_found");
    if (item.deletedAt !== null) throw new HttpError(410, "item_deleted"); // deletion wins over edits
    return item;
  }

  return {
    async createGroup(name: unknown, displayName: unknown) {
      const g = await repo.createGroup({
        name: requireText(name, "group_name", LIMITS.group),
        creatorName: requireText(displayName, "display_name", LIMITS.display),
      });
      return { id: g.id, name: g.name, token: g.token };
    },

    /** Throws 404 for an unknown or deleted group token (used by endpoints that do not otherwise touch the group). */
    async requireGroup(token: string) {
      await group(token);
    },

    /** Everything a client needs. `isCreator` lets the UI show "delete group" without exposing members. */
    async snapshot(token: string, displayName?: string) {
      const g = await group(token);
      const [custom, items] = await Promise.all([repo.listCategories(g.id), repo.listItems(g.id)]);
      return {
        group: { name: g.name },
        isCreator: !!displayName && normalizeName(displayName) === normalizeName(g.creatorName),
        categories: { predefined: PREDEFINED_CATEGORIES, custom },
        items: items.map(publicItem),
      };
    },

    async deleteGroup(token: string, displayName: unknown) {
      const g = await group(token);
      const who = requireText(displayName, "display_name", LIMITS.display);
      if (normalizeName(who) !== normalizeName(g.creatorName)) throw new HttpError(403, "only_creator_can_delete");
      await repo.deleteGroup(g.id);
      await notify(g, "group_deleted");
    },

    /** Creator only (same identity check as deleting). The old link dies at once (404); items, categories and the group stay. */
    async rotateLink(token: string, displayName: unknown) {
      const g = await group(token);
      const who = requireText(displayName, "display_name", LIMITS.display);
      if (normalizeName(who) !== normalizeName(g.creatorName)) throw new HttpError(403, "only_creator_can_rotate");
      const next = await repo.rotateGroupToken(g.id);
      await notify(g, "link_changed"); // on the OLD channel: members' pages refetch and find the old link gone
      return { token: next.token };
    },

    async addCategory(token: string, name: unknown) {
      const g = await group(token);
      const n = requireText(name, "category_name", LIMITS.category);
      if (PREDEFINED_CATEGORIES.some((c) => normalizeName(c.he) === normalizeName(n) || normalizeName(c.en) === normalizeName(n) || c.key === normalizeName(n)))
        throw new HttpError(409, "category_exists");
      const custom = await repo.listCategories(g.id);
      const known = custom.some((c) => normalizeName(c) === normalizeName(n));
      if (!known && custom.length >= limits.categories) throw new HttpError(409, "category_limit");
      await repo.addCategory(g.id, n);
      await notify(g, "categories_changed");
      return { name: n };
    },

    async addItem(token: string, body: { id?: unknown; ts?: unknown; name?: unknown; quantity?: unknown; category?: unknown; displayName?: unknown }): Promise<AddResult> {
      const g = await group(token);
      const name = requireText(body.name, "item_name", LIMITS.item);
      const quantity = quantityOf(body.quantity);
      const addedBy = requireText(body.displayName, "display_name", LIMITS.display);

      // An offline client creates items under its own UUID, so replaying the same request is idempotent.
      let clientId: string | undefined;
      if (body.id !== undefined) {
        if (typeof body.id !== "string" || !UUID.test(body.id)) throw new HttpError(400, "invalid_id");
        clientId = body.id.toLowerCase();
        const prior = await repo.getItem(g.id, clientId);
        if (prior) return prior.deletedAt !== null ? { result: "gone", itemId: prior.id } : { result: "created", item: publicItem(prior) };
      }

      for (let attempt = 0; attempt < 2; attempt++) {
        const existing = await repo.listItems(g.id);
        const d = decideAdd(existing, { name, quantity });
        if (d.action === "warn_exists") return { result: "already_exists", itemId: d.itemId };
        if (d.action === "warn_purchased") return { result: "already_purchased", itemId: d.itemId, offerRestore: true };
        if (d.action === "update_quantity") {
          const item = (await repo.getItem(g.id, d.itemId))!;
          const saved = await repo.saveItem({ ...item, quantity: d.quantity });
          await notify(g, "item_updated", saved.id);
          return { result: "quantity_updated", item: publicItem(saved) };
        }
        if (existing.length >= limits.items) throw new HttpError(409, "item_limit"); // merges and warnings above are still allowed when full
        const category = body.category === undefined || body.category === null || body.category === "" ? await autoCategory(name) : await validCategory(g, String(body.category));
        const t = stamp(body.ts);
        try {
          const saved = await repo.createItem({
            ...(clientId ? { id: clientId } : {}),
            groupId: g.id, name, quantity, category, addedBy, purchased: false, deletedAt: null, nameTs: t, categoryTs: t, purchasedTs: t,
          });
          await notify(g, "item_added", saved.id);
          return { result: "created", item: publicItem(saved) };
        } catch (e) {
          // A concurrent add of the same name won the race: re-run the duplicate decision once.
          if (!(e instanceof HttpError && e.code === "duplicate_name" && attempt === 0)) throw e;
        }
      }
      throw new HttpError(409, "duplicate_name");
    },

    /** Edit name / quantity / category. `baseQuantity` is the quantity the client saw (for conflict detection). */
    async editItem(token: string, id: string, body: { name?: unknown; quantity?: unknown; baseQuantity?: unknown; category?: unknown; ts?: unknown }) {
      const g = await group(token);
      const item = await mutableItem(g, id);
      const change: ItemChange = { ts: stamp(body.ts) };
      if (body.name !== undefined) change.name = requireText(body.name, "item_name", LIMITS.item);
      if (body.category !== undefined) change.category = await validCategory(g, String(body.category));
      if ("quantity" in body) {
        change.quantity = quantityOf(body.quantity);
        if ("baseQuantity" in body) change.baseQuantity = quantityOf(body.baseQuantity);
      }
      const next = applyChange(item, change);
      const saved = await repo.saveItem({ ...item, ...next });
      await notify(g, "item_updated", saved.id);
      return publicItem(saved);
    },

    async setPurchased(token: string, id: string, purchased: boolean, ts?: unknown) {
      const g = await group(token);
      const item = await mutableItem(g, id);
      const next = applyChange(item, { ts: stamp(ts), purchased });
      const saved = await repo.saveItem({ ...item, ...next });
      await notify(g, "item_updated", saved.id);
      return publicItem(saved);
    },

    /** Idempotent: deleting an already-deleted item succeeds. */
    async deleteItem(token: string, id: string, ts?: unknown) {
      const g = await group(token);
      const item = await findItem(g, id);
      if (!item) throw new HttpError(404, "item_not_found");
      if (item.deletedAt === null) {
        await repo.saveItem({ ...item, ...applyChange(item, { ts: stamp(ts), deleted: true }) });
        await notify(g, "item_deleted", id);
      }
    },

    async clearPurchased(token: string) {
      const g = await group(token);
      const t = now();
      const purchased = (await repo.listItems(g.id)).filter((i) => i.purchased);
      for (const i of purchased) await repo.saveItem({ ...i, ...applyChange(i, { ts: t, deleted: true }) });
      if (purchased.length) await notify(g, "purchased_cleared");
      return { deleted: purchased.length };
    },
  };
}
export type Service = ReturnType<typeof createService>;
export { maxQuantity };
