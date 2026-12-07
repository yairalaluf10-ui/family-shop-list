import { ApiError } from "../api";
import type { Snapshot } from "../types";
import { loadCache, saveCache, clearCache, type KV, type Persisted } from "./cache";
import { foldView, remapItemId, uuid, type Op, type OpBody } from "./ops";
import type { Remote } from "./remote";

export type NoticeKind = "itemGone" | "duplicateName" | "full" | "rejected";

export interface SyncState {
  /** What the user sees: last server state + pending changes. null until first load (or no cache while offline). */
  view: Snapshot | null;
  pending: number;
  online: boolean;
  gone: boolean;
  /** True once a load was attempted and nothing is available (offline first visit). */
  failed: boolean;
}


/**
 * Offline-first sync for one group: the UI reads `view`; changes go into a persisted outbox and are replayed in order
 * whenever the network is available. The server applies the conflict rules (larger quantity wins, last write wins for
 * name/category/purchased, delete wins); afterwards the engine reloads the server state.
 */
export class GroupSync {
  private p: Persisted;
  private online = true;
  private gone = false;
  private failed = false;
  private running: Promise<void> | null = null;
  private again = false;
  /** Changes the server already accepted but whose result is not in `p.server` yet. They stay in the view until the next pull so items do not blink out and back in. Memory only. */
  private settled: Op[] = [];
  private listeners = new Set<() => void>();
  private state: SyncState;

  constructor(
    private o: { token: string; kv: KV; remote: Remote; now?: () => number; onNotice?: (k: NoticeKind) => void },
  ) {
    this.p = loadCache(o.kv, o.token);
    this.state = this.compute();
  }

  getState = () => this.state;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  private compute(): SyncState {
    return {
      view: this.p.server ? foldView(this.p.server, [...this.settled, ...this.p.outbox]) : null,
      pending: this.p.outbox.length,
      online: this.online,
      gone: this.gone,
      failed: this.failed && !this.p.server,
    };
  }
  private emit() {
    this.state = this.compute();
    this.listeners.forEach((l) => l());
  }
  private save() {
    saveCache(this.o.kv, this.o.token, this.p);
  }

  enqueue(body: OpBody): void {
    const op = { ...body, opId: uuid(), ts: (this.o.now ?? Date.now)() } as Op;
    this.p.outbox.push(op);
    this.save();
    this.emit();
    void this.sync();
  }

  setOnline(v: boolean) {
    if (this.online === v) return;
    this.online = v;
    this.emit();
    if (v) void this.sync();
  }

  /** Flush pending changes, then reload from the server. Calls made while running are coalesced into one more pass. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.flush();
        if (!this.p.outbox.length) await this.pull();
      } while (this.again && !this.gone);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pull() {
    try {
      this.p.server = await this.o.remote.getGroup();
      this.settled = [];
      this.online = true;
      this.failed = false;
      this.save();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) this.markGone();
      else {
        this.failed = true;
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) this.online = false;
      }
    }
    this.emit();
  }

  private markGone() {
    this.gone = true;
    this.p = { v: 1, server: null, outbox: [] };
    this.settled = [];
    clearCache(this.o.kv, this.o.token);
  }

  private async flush() {
    while (this.p.outbox.length) {
      const op = this.p.outbox[0]!;
      try {
        const r = await this.o.remote.send(op);
        this.p.outbox.shift();
        let settle = true;
        if (op.type === "add" && r) {
          if (r.result === "gone") {
            settle = false;
            this.p.outbox = this.p.outbox.filter((o) => !("itemId" in o && o.itemId === op.itemId));
            this.o.onNotice?.("itemGone");
          } else if (r.result !== "created") {
            settle = false;
            // resolved onto an existing item: later pending changes now refer to that item
            const to = "item" in r ? r.item.id : r.itemId;
            this.p.outbox = remapItemId(this.p.outbox, op.itemId, to);
          }
        }
        if (settle) this.settled.push(op);
        this.online = true;
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        if (e.status === 0 || e.status >= 500 || e.status === 429) {
          this.online = false; // keep the change, retry later
          this.save();
          this.emit();
          return;
        }
        if (e.status === 404 && e.code === "group_not_found") {
          this.markGone();
          this.emit();
          return;
        }
        // The server rejected this one change: drop it and tell the user why.
        this.p.outbox.shift();
        const gone = e.status === 410 || e.status === 404;
        if (gone) {
          if (op.type !== "delete") this.o.onNotice?.("itemGone");
          if (op.type === "add") this.p.outbox = this.p.outbox.filter((o) => !("itemId" in o && o.itemId === op.itemId));
        } else this.o.onNotice?.(e.code === "duplicate_name" ? "duplicateName" : e.code === "item_limit" || e.code === "category_limit" ? "full" : "rejected");
      }
      this.save();
      this.emit();
    }
  }
}
