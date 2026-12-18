import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { HttpError, type Broadcaster, type Group, type Item, type NewItem, type Repo } from "../types.js";

const ms = (v: string | null) => (v === null ? null : new Date(v).getTime());
const iso = (v: number | null) => (v === null ? null : new Date(v).toISOString());

interface ItemRow {
  id: string; group_id: string; name: string; quantity: number | string | null; category: string; added_by: string;
  purchased: boolean; deleted_at: string | null; name_ts: string; category_ts: string; purchased_ts: string;
}
const toItem = (r: ItemRow): Item => ({
  id: r.id, groupId: r.group_id, name: r.name, quantity: r.quantity === null ? null : Number(r.quantity),
  category: r.category, addedBy: r.added_by, purchased: r.purchased, deletedAt: ms(r.deleted_at),
  nameTs: ms(r.name_ts)!, categoryTs: ms(r.category_ts)!, purchasedTs: ms(r.purchased_ts)!,
});
const toRow = (i: NewItem) => ({
  ...(i.id ? { id: i.id } : {}),
  group_id: i.groupId, name: i.name, quantity: i.quantity, category: i.category, added_by: i.addedBy,
  purchased: i.purchased, deleted_at: iso(i.deletedAt), name_ts: iso(i.nameTs), category_ts: iso(i.categoryTs),
  purchased_ts: iso(i.purchasedTs), updated_at: new Date().toISOString(),
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function check(res: { data: unknown; error: { code?: string; message: string } | null }): any {
  if (res.error) {
    // a reused client-chosen item id (primary key) is not a duplicate name; never reveal anything about the other row
    if (res.error.code === "23505") throw new HttpError(409, res.error.message.includes("items_pkey") ? "id_conflict" : "duplicate_name");
    throw new HttpError(500, "db_error", res.error.message);
  }
  return res.data;
}

interface GroupRow { id: string; name: string; token: string; creator_name: string }
const toGroup = (r: GroupRow): Group => ({ id: r.id, name: r.name, token: r.token, creatorName: r.creator_name });

/** Supabase-backed Repo. Uses the secret/service key: server only. */
export class SupabaseRepo implements Repo {
  private db: SupabaseClient;
  constructor(url: string, key: string) {
    this.db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async createGroup(g: { name: string; creatorName: string }): Promise<Group> {
    return toGroup(check(await this.db.from("groups").insert({ name: g.name, creator_name: g.creatorName }).select("id,name,token,creator_name").single()));
  }
  async getGroupByToken(token: string): Promise<Group | null> {
    const r = check(await this.db.from("groups").select("id,name,token,creator_name").eq("token", token).maybeSingle());
    return r ? toGroup(r) : null;
  }
  async rotateGroupToken(id: string): Promise<Group> {
    const token = randomBytes(24).toString("hex"); // same format as the column default
    const r = check(await this.db.from("groups").update({ token }).eq("id", id).select("id,name,token,creator_name").maybeSingle());
    if (!r) throw new HttpError(404, "group_not_found");
    return toGroup(r);
  }
  async deleteGroup(id: string) {
    check(await this.db.from("groups").delete().eq("id", id)); // cascades to categories and items
  }
  async listCategories(groupId: string) {
    const rows = check(await this.db.from("categories").select("name").eq("group_id", groupId)) ?? [];
    return rows.map((r: { name: string }) => r.name);
  }
  async addCategory(groupId: string, name: string) {
    const res = await this.db.from("categories").insert({ group_id: groupId, name });
    if (res.error && res.error.code !== "23505") throw new HttpError(500, "db_error", res.error.message); // already exists is fine
  }
  async listItems(groupId: string) {
    const rows = check(await this.db.from("items").select("*").eq("group_id", groupId).is("deleted_at", null)) ?? [];
    return (rows as ItemRow[]).map(toItem);
  }
  async getItem(groupId: string, id: string) {
    const r = check(await this.db.from("items").select("*").eq("group_id", groupId).eq("id", id).maybeSingle());
    return r ? toItem(r as ItemRow) : null;
  }
  async createItem(n: NewItem) {
    return toItem(check(await this.db.from("items").insert(toRow(n)).select("*").single()) as ItemRow);
  }
  async saveItem(item: Item) {
    return toItem(check(await this.db.from("items").update(toRow(item)).eq("id", item.id).eq("group_id", item.groupId).select("*").single()) as ItemRow);
  }
}

/** Broadcasts over Supabase Realtime's REST endpoint on the channel `group:<token>`; clients refetch on events. */
export class SupabaseBroadcaster implements Broadcaster {
  constructor(private url: string, private key: string) {}
  async publish(token: string, event: { kind: string; itemId?: string }) {
    try {
      await fetch(`${this.url}/realtime/v1/api/broadcast`, {
        method: "POST",
        headers: { apikey: this.key, Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [{ topic: `group:${token}`, event: "change", payload: event, private: false }] }),
      });
    } catch {
      // realtime is best-effort; clients also refetch on reconnect
    }
  }
}
