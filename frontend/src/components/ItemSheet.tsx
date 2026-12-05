import { useEffect, useRef, useState, type FormEvent } from "react";
import { categoryIcon } from "../categoryIcons";
import { parseQuantityInput } from "../logic";
import { he } from "../strings";
import type { Item, Snapshot } from "../types";

const NEW = "__new__";

interface Props {
  item?: Item;
  categories: Snapshot["categories"];
  onSubmit: (v: { name: string; quantity: number | null; category: string | null }) => Promise<void>;
  onCreateCategory: (name: string) => Promise<string>;
  onDelete?: () => void;
  onClose: () => void;
}

/** Bottom sheet used for both adding and editing an item. `category: null` means "assign automatically". */
export default function ItemSheet({ item, categories, onSubmit, onCreateCategory, onDelete, onClose }: Props) {
  const editing = !!item;
  const [name, setName] = useState(item?.name ?? "");
  const [quantity, setQuantity] = useState(item?.quantity == null ? "" : String(item.quantity));
  const [category, setCategory] = useState(item?.category ?? "");
  const [newCategory, setNewCategory] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) return setError(he.errors.item_name_required!);
    const q = parseQuantityInput(quantity);
    if (q === undefined) return setError(he.invalidQuantity);
    setBusy(true);
    setError("");
    try {
      let chosen: string | null = category === "" ? null : category;
      if (category === NEW) {
        if (!newCategory.trim()) {
          setBusy(false);
          return setError(he.errors.category_name_required!);
        }
        chosen = await onCreateCategory(newCategory.trim());
      }
      await onSubmit({ name: trimmed, quantity: q, category: chosen });
    } catch (err) {
      setError(err instanceof Error ? err.message : he.genericError);
      setBusy(false);
    }
  }

  return (
    <div className="backdrop sheet-backdrop" onClick={onClose}>
      <form className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.stopPropagation()} onSubmit={submit} noValidate>
        <div className="sheet-grip" aria-hidden="true" />
        <h2 id="sheet-title">{editing ? he.editItem : he.addItem}</h2>

        <label className="field">
          <span>{he.itemName}</span>
          <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" enterKeyHint="done" />
        </label>

        <label className="field">
          <span>{he.quantity}</span>
          <input value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="decimal" autoComplete="off" />
        </label>

        <label className="field">
          <span>{he.category}</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {!editing && <option value="">{he.autoCategory}</option>}
            {categories.predefined.map((c) => (
              <option key={c.key} value={c.key}>
                {categoryIcon(c.key)} {c.he}
              </option>
            ))}
            {categories.custom.map((c) => (
              <option key={c} value={c}>
                {categoryIcon(c, true)} {c}
              </option>
            ))}
            <option value={NEW}>{he.newCategory}</option>
          </select>
        </label>

        {category === NEW && (
          <label className="field">
            <span>{he.newCategoryName}</span>
            <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} maxLength={40} autoComplete="off" />
          </label>
        )}

        <p className="form-error" role="alert">
          {error}
        </p>

        <div className="row-actions">
          {editing && onDelete && (
            <button type="button" className="btn btn-danger-ghost" onClick={onDelete}>
              {he.delete}
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {he.cancel}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {editing ? he.save : he.add}
          </button>
        </div>
      </form>
    </div>
  );
}
