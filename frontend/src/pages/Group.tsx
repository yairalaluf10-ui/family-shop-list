import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import ConfirmDialog from "../components/ConfirmDialog";
import ItemSheet from "../components/ItemSheet";
import { useToast } from "../components/Toast";
import { errorMessage } from "../errors";
import { groupActive, purchasedItems } from "../logic";
import { forgetGroup, getDisplayName, saveGroup, setDisplayName } from "../storage";
import { he } from "../strings";
import type { Item, Snapshot } from "../types";

type Load = "loading" | "ok" | "gone" | "error";
type Dialog = { kind: "deleteGroup" } | { kind: "clearPurchased" } | { kind: "restore"; itemId: string } | null;

export default function Group() {
  const { token = "" } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(getDisplayName());
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [load, setLoad] = useState<Load>("loading");
  const [sheet, setSheet] = useState<{ item?: Item } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showPurchased, setShowPurchased] = useState(true);
  const snapRef = useRef<Snapshot | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await api.getGroup(token, name);
      snapRef.current = s;
      setSnap(s);
      setLoad("ok");
      saveGroup({ token, name: s.group.name });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        forgetGroup(token);
        setLoad("gone");
      } else if (snapRef.current) toast.show(errorMessage(e), "error");
      else setLoad("error");
    }
  }, [token, name, toast]);

  useEffect(() => {
    if (!name) return;
    void refresh();
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [name, refresh]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [menuOpen]);

  /** Run an action, then refresh. Item/group errors are shown in Hebrew; a deleted group ends the session. */
  async function act(fn: () => Promise<void>) {
    try {
      await fn();
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && e.code === "group_not_found") {
        forgetGroup(token);
        setLoad("gone");
      } else if (e instanceof ApiError && (e.status === 410 || e.code === "item_not_found")) {
        toast.show(he.itemGone, "warn");
        await refresh();
      } else toast.show(errorMessage(e), "error");
    }
  }

  const link = `${window.location.origin}/g/${token}`;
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
    const editing = sheet?.item;
    try {
      if (editing) {
        const body: Parameters<typeof api.editItem>[2] = {};
        if (v.name !== editing.name) body.name = v.name;
        if (v.category && v.category !== editing.category) body.category = v.category;
        if (v.quantity !== editing.quantity) {
          body.quantity = v.quantity;
          body.baseQuantity = editing.quantity;
        }
        if (Object.keys(body).length) await api.editItem(token, editing.id, body);
        toast.show(he.saved);
      } else {
        const r = await api.addItem(token, { name: v.name, quantity: v.quantity, ...(v.category ? { category: v.category } : {}), displayName: name });
        if (r.result === "created") toast.show(he.itemAdded);
        else if (r.result === "already_exists") toast.show(he.itemExists, "warn");
        else if (r.result === "quantity_updated") toast.show(he.quantityUpdated(String(r.item.quantity)), "info");
        else setDialog({ kind: "restore", itemId: r.itemId });
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 410 || e.code === "item_not_found")) {
        setSheet(null);
        toast.show(he.itemGone, "warn");
        await refresh();
        return;
      }
      if (e instanceof ApiError && e.code === "duplicate_name") throw new Error(he.duplicateName);
      throw new Error(errorMessage(e));
    }
    setSheet(null);
    await refresh();
  }

  async function createCategory(n: string): Promise<string> {
    try {
      const r = await api.addCategory(token, n);
      return r.name;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // already exists (predefined name or a concurrent add): reuse the typed name if it is already custom
        if (snapRef.current?.categories.custom.some((c) => c.toLowerCase() === n.toLowerCase())) return n;
        throw new Error(he.categoryExists);
      }
      throw new Error(errorMessage(e));
    }
  }

  // --- first entry: ask for the display name ---
  if (!name) return <NameGate onDone={(n) => { setDisplayName(n); setName(n.trim()); }} />;

  if (load === "gone")
    return (
      <main className="page center">
        <h1>{he.groupGone}</h1>
        <Link className="btn btn-primary" to="/">
          {he.toHome}
        </Link>
      </main>
    );
  if (load === "error")
    return (
      <main className="page center">
        <p>{he.networkError}</p>
        <button className="btn btn-primary" onClick={() => { setLoad("loading"); void refresh(); }}>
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
                <li role="none"><button role="menuitem" onClick={() => { setMenuOpen(false); forgetGroup(token); nav("/"); }}>{he.forget}</button></li>
                {snap.isCreator && <li role="none"><button role="menuitem" className="danger" onClick={() => { setMenuOpen(false); setDialog({ kind: "deleteGroup" }); }}>{he.deleteGroup}</button></li>}
              </ul>
            </>
          )}
        </div>
      </header>

      <main className="list-area">
        {groups.length === 0 && purchased.length === 0 && <p className="empty">{he.emptyList}</p>}

        {groups.map((g, idx) => (
          <section key={g.key} aria-labelledby={`cat-${idx}`} className="category">
            <h2 id={`cat-${idx}`} className="category-title">{g.label}</h2>
            <ul className="plain-list card-list">
              {g.items.map((i) => (
                <ItemRow key={i.id} item={i} onToggle={() => act(async () => void (await api.purchase(token, i.id)))} onOpen={() => setSheet({ item: i })} />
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
                    <ItemRow key={i.id} item={i} onToggle={() => act(async () => void (await api.restore(token, i.id)))} onOpen={() => setSheet({ item: i })} />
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

      <button className="fab" aria-label={he.addItem} onClick={() => setSheet({})}>
        <span aria-hidden="true">+</span>
      </button>

      {sheet && (
        <ItemSheet
          item={sheet.item}
          categories={snap.categories}
          onSubmit={submitItem}
          onCreateCategory={createCategory}
          onDelete={sheet.item ? () => { const id = sheet.item!.id; setSheet(null); void act(async () => void (await api.deleteItem(token, id))); } : undefined}
          onClose={() => setSheet(null)}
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
          onConfirm={() => { setDialog(null); void act(async () => void (await api.clearPurchased(token))); }}
        />
      )}
      {dialog?.kind === "restore" && (
        <ConfirmDialog
          title={he.alreadyPurchasedTitle}
          body={he.alreadyPurchasedBody}
          confirmLabel={he.restore}
          onCancel={() => setDialog(null)}
          onConfirm={() => { const id = dialog.itemId; setDialog(null); void act(async () => void (await api.restore(token, id))); }}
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
