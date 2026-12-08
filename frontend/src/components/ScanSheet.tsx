import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../errors";
import { initialRows, rowStatus, type ReviewRow, type ScanSuggestion } from "../scan";
import { he } from "../strings";
import type { Item } from "../types";

interface Props {
  items: Item[];
  /** Shrinks and uploads the photo; resolves with the suggestions. Rejections are shown as the error message. */
  scan: (file: File) => Promise<ScanSuggestion[]>;
  onConfirm: (rows: ReviewRow[]) => void;
  onClose: () => void;
}

type Step = { kind: "intro" } | { kind: "reading" } | { kind: "review"; rows: ReviewRow[] };

/** Scan a photographed list: choose a photo, wait for the suggestions, review and correct them, then add. */
export default function ScanSheet({ items, scan, onConfirm, onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: "intro" });
  const [message, setMessage] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      alive.current = false; // a photo still being read is ignored once the sheet is closed
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setMessage("");
    setStep({ kind: "reading" });
    try {
      const found = await scan(file);
      if (!alive.current) return;
      if (found.length === 0) {
        setMessage(he.scan.none);
        setStep({ kind: "intro" });
      } else setStep({ kind: "review", rows: initialRows(found, items) });
    } catch (e) {
      if (!alive.current) return;
      setMessage(errorMessage(e));
      setStep({ kind: "intro" });
    }
    if (fileRef.current) fileRef.current.value = ""; // choosing the same photo again must trigger a new scan
  }

  const rows = step.kind === "review" ? step.rows : [];
  const edit = (key: number, patch: Partial<ReviewRow>) =>
    setStep({ kind: "review", rows: rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  const ready = rows.filter((r) => r.checked && ["new", "update_quantity"].includes(rowStatus(items, r)));

  return (
    <div className="backdrop sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="scan-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="scan-title">{he.scan.title}</h2>

        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void onFile(e.target.files?.[0])} />

        {step.kind !== "review" && <p className="scan-privacy">{he.scan.privacy}</p>}

        {step.kind === "reading" && (
          <p role="status" className="scan-status">
            {he.scan.reading}
          </p>
        )}

        {step.kind === "intro" && (
          <>
            <p className="form-error" role="alert">
              {message}
            </p>
            <button type="button" className="btn btn-primary btn-block" onClick={() => fileRef.current?.click()}>
              {he.scan.choose}
            </button>
          </>
        )}

        {step.kind === "review" && (
          <>
            <p className="scan-privacy">{he.scan.reviewHint}</p>
            <ul className="scan-list">
              {rows.map((r) => {
                const status = rowStatus(items, r);
                const note = r.unclear ? he.scan.unclear : he.scan.status[status];
                return (
                  <li key={r.key} className={r.unclear ? "scan-row scan-row--unclear" : "scan-row"}>
                    <input type="checkbox" checked={r.checked} aria-label={he.scan.include(r.name)} onChange={(e) => edit(r.key, { checked: e.target.checked, ...(e.target.checked ? { unclear: false } : {}) })} />
                    <input className="scan-name" aria-label={he.scan.nameLabel} value={r.name} maxLength={100} autoComplete="off" onChange={(e) => edit(r.key, { name: e.target.value, unclear: false })} />
                    <input className="scan-qty" aria-label={he.scan.quantityLabel} value={r.quantity} inputMode="decimal" autoComplete="off" onChange={(e) => edit(r.key, { quantity: e.target.value })} />
                    {note && <small className="scan-note">{note}</small>}
                  </li>
                );
              })}
            </ul>
            <div className="row-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStep({ kind: "intro" })}>
                {he.scan.again}
              </button>
              <button type="button" className="btn btn-primary" disabled={ready.length === 0} onClick={() => onConfirm(rows)}>
                {he.scan.addButton(ready.length)}
              </button>
            </div>
          </>
        )}

        <div className="row-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {he.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
