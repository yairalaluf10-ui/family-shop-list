import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { categoryIcon } from "../categoryIcons";
import ConfirmDialog from "../components/ConfirmDialog";
import ItemSheet from "../components/ItemSheet";
import ScanSheet from "../components/ScanSheet";
import { useToast } from "../components/Toast";
import { decideAdd } from "../domain/duplicates";
import { GROUP_LIMITS } from "../domain/limits";
import { normalizeName } from "../domain/normalize";
import { errorMessage } from "../errors";
import { clearCache } from "../offline/cache";
import { uuid } from "../offline/ops";
import { subscribeToGroup } from "../offline/realtime";
import { apiRemote } from "../offline/remote";
import { GroupSync, type NoticeKind } from "../offline/sync";
import { groupActive, publicOrigin, purchasedItems } from "../logic";
import { nativeShare } from "../native";
import { planAdds, shrinkImage, type ReviewRow } from "../scan";
import { forgetGroup, getDisplayName, saveGroup, setDisplayName } from "../storage";
import { he } from "../strings";
import type { Item, Snapshot } from "../types";

const SLOW_SYNC_MS = 4000;

type Dialog = { kind: "deleteGroup" } | { kind: "rotateLink" } | { kind: "clearPurchased" } | { kind: "clearAll" } | { kind: "forget" } | { kind: "restore"; itemId: string } | null;

export default function Group() {
  const { token = "" } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(getDisplayName());
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [sheet, setSheet] = useState<{ item?: Item } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showPurchased, setShowPurchased] = useState(true);
  const [scanOpen, setScanOpen] = useState(false);

  // Offline-first engine: the UI reads `st.view` (server state + pending changes) and queues changes through `sync`.
  const sync = useMemo(
    () =>
      new GroupSync({
        token,
        kv: localStorage,
        remote: apiRemote(token, name),
        onNotice: (k: NoticeKind) => toastRef.current.show(k === "itemGone" ? he.itemGone : k === "duplicateName" ? he.droppedDuplicate : k === "full" ? he.droppedFull : he.droppedRejected, "warn"),
      }),
    [token, name],
  );
  const st = useSyncExternalStore(sync.subscribe, sync.getState);
  const snap = st.view;
  // A quick sync is not worth a banner (it would push the list down and back up): show it only if it drags on.
  const syncing = st.online && st.pending > 0;
  const [slowSync, setSlowSync] = useState(false);
  useEffect(() => {
    if (!syncing) return setSlowSync(false);
    const t = window.setTimeout(() => setSlowSync(true), SLOW_SYNC_MS);
    return () => window.clearTimeout(t);
  }, [syncing]);
  const load = st.gone ? "gone" : !snap && st.failed ? "error" : snap ? "ok" : "loading";

  useEffect(() => {
    if (!name) return;
    void sync.sync();
    const run = () => void sync.sync();
    const onVisible = () => document.visibilityState === "visible" && run();
    const up = () => sync.setOnline(true);
    const down = () => sync.setOnline(false);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const stopRealtime = subscribeToGroup(token, run);
    const poll = window.setInterval(() => document.visibilityState === "visible" && run(), 20_000); // fallback if realtime drops
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      stopRealtime();
      window.clearInterval(poll);
    };
  }, [name, token, sync]);

  useEffect(() => {
    if (snap) saveGroup({ token, name: snap.group.name });
  }, [token, snap?.group.name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (st.gone) forgetGroup(token);
  }, [st.gone, token]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [menuOpen]);

  const link = `${publicOrigin(import.meta.env.VITE_PUBLIC_URL as string | undefined, window.location.origin)}/g/${token}`;
  async function copyLink() {
    setMenuOpen(false);
    try {
      await navigator.clipboard.writeText(link);
      toast.show(he.linkCopied);
    } catch {
      toast.show(link);
    }
  }
  async function share() {
    setMenuOpen(false);
    if (await nativeShare(snap?.group.name ?? he.appName, link)) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: snap?.group.name ?? he.appName, url: link });
        return;
      } catch {
        return; // user dismissed the share sheet
      }
    }
    await copyLink();
  }

  async function submitItem(v: { name: string; quantity: number | null; category: string | null }) {
    if (!snap) return;
    const editing = sheet?.item;
    if (editing) {
      const taken = snap.items.some((i) => i.id !== editing.id && normalizeName(i.name) === normalizeName(v.name));
      if (taken) throw new Error(he.duplicateName);
      const body: { name?: string; category?: string; quantity?: number | null; baseQuantity?: number | null } = {};
      if (v.name !== editing.name) body.name = v.name;
      if (v.category && v.category !== editing.category) body.category = v.category;
      if (v.quantity !== editing.quantity) {
        body.quantity = v.quantity;
        body.baseQuantity = editing.quantity;
      }
      if (Object.keys(body).length) sync.enqueue({ type: "edit", itemId: editing.id, ...body });
      toast.show(he.saved);
    } else {
      const d = decideAdd(snap.items, { name: v.name, quantity: v.quantity });
      if (d.action === "warn_exists") toast.show(he.itemExists, "warn");
      else if (d.action === "warn_purchased") {
        setSheet(null);
        setDialog({ kind: "restore", itemId: d.itemId });
        return;
      } else if (d.action === "create" && snap.items.length >= GROUP_LIMITS.items) {
        throw new Error(he.errors.item_limit!); // shown in the sheet; nothing is queued
      } else {
        sync.enqueue({ type: "add", itemId: uuid(), name: v.name, quantity: v.quantity, ...(v.category ? { category: v.category } : {}), displayName: name });
        if (d.action === "update_quantity") toast.show(he.quantityUpdated(String(d.quantity)), "info");
        else toast.show(he.itemAdded);
      }
    }
    setSheet(null);
  }

  async function runScan(file: File) {
    const image = await shrinkImage(file);
    return (await api.scan(token, image)).items;
  }

  function confirmScan(rows: ReviewRow[]) {
    if (!snap) return;
    const plan = planAdds(rows, snap.items);
    // same path as adding by hand: queued offline-safe, duplicates and quantities resolved by the server rules
    for (const a of plan.add) sync.enqueue({ type: "add", itemId: uuid(), name: a.name, quantity: a.quantity, displayName: name });
    setScanOpen(false);
    toast.show(he.scan.result(plan.created, plan.updated, plan.skipped), plan.skipped ? "warn" : "info");
  }

  async function createCategory(n: string): Promise<string> {
    const key = normalizeName(n);
    const custom = snap?.categories.custom.find((c) => normalizeName(c) === key);
    if (custom) return custom; // already exists in this group: reuse
    if (snap?.categories.predefined.some((c) => normalizeName(c.he) === key || normalizeName(c.en) === key)) throw new Error(he.categoryExists);
    if (snap && snap.categories.custom.length >= GROUP_LIMITS.categories) throw new Error(he.errors.category_limit!);
    sync.enqueue({ type: "addCategory", name: n.trim() });
    return n.trim();
  }

  // --- first entry: ask for the display name ---
  if (!name) return <NameGate onDone={(n) => { setDisplayName(n); setName(n.trim()); }} />;

  if (load === "gone")
    return (
      <main className="page center">
        <h1>{he.groupGone}</h1>
        <p>{he.groupGoneHint}</p>
        <Link className="btn btn-primary" to="/">
          {he.toHome}
        </Link>
      </main>
    );
  if (load === "error")
    return (
      <main className="page center">
        <p>{he.networkError}</p>
        <button className="btn btn-primary" onClick={() => void sync.sync()}>
          {he.retry}
        </button>
      </main>
    );
  if (!snap) return <main className="page center"><p role="status">{he.loading}</p></main>;

  const groups = groupActive(snap.items, snap.categories);
  const purchased = purchasedItems(snap.items);

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link to="/" className="icon-btn" aria-label={he.back}>
          <span aria-hidden="true">›</span>
        </Link>
        <h1 className="topbar-title">{snap.group.name}</h1>
        <button className="add-btn" aria-label={he.addItem} onClick={() => setSheet({})}>
          <span aria-hidden="true">+</span>
        </button>
        <div className="menu-wrap">
          <button className="icon-btn" aria-label={he.menu} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            <span aria-hidden="true">⋮</span>
          </button>
          {menuOpen && (
            <>
              <div className="menu-scrim" onClick={() => setMenuOpen(false)} />
              <ul className="menu" role="menu">
                <li role="none"><button role="menuitem" onClick={share}>{he.share}</button></li>
                <li role="none"><button role="menuitem" onClick={copyLink}>{he.copyLink}</button></li>
                <li role="none"><button role="menuitem" onClick={() => { setMenuOpen(false); setScanOpen(true); }}>{he.scan.menu}<small className="menu-hint">{he.scan.menuHint}</small></button></li>
                <li role="none"><button role="menuitem" onClick={() => { setMenuOpen(false); setDialog({ kind: "forget" }); }}>{he.forget}<small className="menu-hint">{he.forgetHint}</small></button></li>
                {snap.items.length > 0 && <li role="none"><button role="menuitem" className="danger" onClick={() => { setMenuOpen(false); setDialog({ kind: "clearAll" }); }}>{he.clearAll}<small className="menu-hint">{he.clearAllHint}</small></button></li>}
                {snap.isCreator && <li role="none"><button role="menuitem" onClick={() => { setMenuOpen(false); setDialog({ kind: "rotateLink" }); }}>{he.rotateLink}<small className="menu-hint">{he.rotateLinkHint}</small></button></li>}
                {snap.isCreator && <li role="none"><button role="menuitem" className="danger" onClick={() => { setMenuOpen(false); setDialog({ kind: "deleteGroup" }); }}>{he.deleteGroup}<small className="menu-hint">{he.deleteGroupHint}</small></button></li>}
              </ul>
            </>
          )}
        </div>
      </header>

      {(!st.online || (syncing && slowSync)) && (
        <div className={`sync-banner${st.online ? " is-syncing" : ""}`} role="status">
          {st.online ? he.syncingBanner(st.pending) : he.offlineBanner(st.pending)}
        </div>
      )}

      <main className="list-area">
        {groups.length === 0 && purchased.length === 0 && <p className="empty">{he.emptyList}</p>}

        {groups.map((g, idx) => (
          <section key={g.key} aria-labelledby={`cat-${idx}`} className="category">
            <h2 id={`cat-${idx}`} className="category-title">
              <span className="category-icon" aria-hidden="true">{categoryIcon(g.key, snap?.categories.custom.includes(g.key))}</span>
              {g.label}
            </h2>
            <ul className="plain-list card-list">
              {g.items.map((i) => (
                <ItemRow key={i.id} item={i} onToggle={() => sync.enqueue({ type: "purchase", itemId: i.id })} onOpen={() => setSheet({ item: i })} />
              ))}
            </ul>
          </section>
        ))}

        {purchased.length > 0 && (
          <section aria-labelledby="purchased-title" className="category purchased">
            <h2 id="purchased-title" className="category-title">
              <button className="disclosure" aria-expanded={showPurchased} onClick={() => setShowPurchased((s) => !s)}>
                {he.purchased} ({purchased.length}) <span aria-hidden="true">{showPurchased ? "▾" : "▸"}</span>
              </button>
            </h2>
            {showPurchased && (
              <>
                <ul className="plain-list card-list">
                  {purchased.map((i) => (
                    <ItemRow key={i.id} item={i} onToggle={() => sync.enqueue({ type: "restore", itemId: i.id })} onOpen={() => setSheet({ item: i })} />
                  ))}
                </ul>
                <button className="btn btn-danger-ghost btn-block" onClick={() => setDialog({ kind: "clearPurchased" })}>
                  {he.clearPurchased}
                </button>
              </>
            )}
          </section>
        )}
      </main>

      {sheet && (
        <ItemSheet
          item={sheet.item}
          categories={snap.categories}
          onSubmit={submitItem}
          onCreateCategory={createCategory}
          onDelete={sheet.item ? () => { const id = sheet.item!.id; setSheet(null); sync.enqueue({ type: "delete", itemId: id }); } : undefined}
          onClose={() => setSheet(null)}
        />
      )}

      {scanOpen && <ScanSheet items={snap.items} scan={runScan} onConfirm={confirmScan} onClose={() => setScanOpen(false)} />}

      {dialog?.kind === "rotateLink" && (
        <ConfirmDialog
          title={he.rotateLinkTitle}
          body={he.rotateLinkBody(st.pending)}
          confirmLabel={he.rotateLinkConfirm}
          danger={st.pending > 0}
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            setDialog(null);
            try {
              const r = await api.rotateLink(token, name);
              forgetGroup(token);
              clearCache(localStorage, token);
              toast.show(he.linkRotated);
              nav(`/g/${r.token}`, { replace: true });
            } catch (e) {
              toast.show(errorMessage(e), "error");
            }
          }}
        />
      )}
      {dialog?.kind === "deleteGroup" && (
        <ConfirmDialog
          title={he.deleteGroupTitle}
          body={he.deleteGroupBody}
          confirmLabel={he.deleteGroup}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            setDialog(null);
            try {
              await api.deleteGroup(token, name);
              forgetGroup(token);
              clearCache(localStorage, token);
              nav("/");
            } catch (e) {
              toast.show(errorMessage(e), "error");
            }
          }}
        />
      )}
      {dialog?.kind === "clearPurchased" && (
        <ConfirmDialog
          title={he.clearPurchasedTitle}
          body={he.clearPurchasedBody(purchased.length)}
          confirmLabel={he.delete}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => { setDialog(null); purchased.forEach((i) => sync.enqueue({ type: "delete", itemId: i.id })); }}
        />
      )}
      {dialog?.kind === "clearAll" && (
        <ConfirmDialog
          title={he.clearAllTitle}
          body={he.clearAllBody(snap.items.length)}
          confirmLabel={he.clearAllConfirm}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => { setDialog(null); snap.items.forEach((i) => sync.enqueue({ type: "delete", itemId: i.id })); }}
        />
      )}
      {dialog?.kind === "forget" && (
        <ConfirmDialog
          title={he.forgetTitle}
          body={he.forgetBody(st.pending)}
          confirmLabel={he.forgetConfirm}
          danger={st.pending > 0}
          onCancel={() => setDialog(null)}
          onConfirm={() => { setDialog(null); forgetGroup(token); clearCache(localStorage, token); nav("/"); }}
        />
      )}
      {dialog?.kind === "restore" && (
        <ConfirmDialog
          title={he.alreadyPurchasedTitle}
          body={he.alreadyPurchasedBody}
          confirmLabel={he.restore}
          onCancel={() => setDialog(null)}
          onConfirm={() => { const id = dialog.itemId; setDialog(null); sync.enqueue({ type: "restore", itemId: id }); }}
        />
      )}
    </div>
  );
}

function ItemRow({ item, onToggle, onOpen }: { item: Item; onToggle: () => void; onOpen: () => void }) {
  return (
    <li className={`item${item.purchased ? " is-purchased" : ""}`}>
      <button
        className="check"
        role="checkbox"
        aria-checked={item.purchased}
        aria-label={item.purchased ? he.markActive(item.name) : he.markPurchased(item.name)}
        onClick={onToggle}
      >
        <span aria-hidden="true">{item.purchased ? "✓" : ""}</span>
      </button>
      <button className="item-body" onClick={onOpen}>
        <span className="item-name">{item.name}</span>
        {item.addedBy && <span className="item-meta">{he.addedBy(item.addedBy)}</span>}
      </button>
      {item.quantity !== null && <span className="qty">{item.quantity}</span>}
    </li>
  );
}

function NameGate({ onDone }: { onDone: (name: string) => void }) {
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) return setErr(he.required);
    onDone(value);
  }
  return (
    <main className="page">
      <form className="card" onSubmit={submit} noValidate>
        <h1>{he.askName}</h1>
        <p className="muted">{he.askNameHint}</p>
        <label className="field">
          <span>{he.yourName}</span>
          <input value={value} onChange={(e) => setValue(e.target.value)} maxLength={40} autoComplete="nickname" autoFocus aria-describedby="e-gate" />
          <small id="e-gate" className="field-error" role="alert">{err}</small>
        </label>
        <button className="btn btn-primary btn-block">{he.continue}</button>
      </form>
    </main>
  );
}
