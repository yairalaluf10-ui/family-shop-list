import { ApiError } from "./api";
import { decideAdd, type ExistingItem } from "./domain/duplicates";
import { GROUP_LIMITS } from "./domain/limits";
import { parseQuantityInput } from "./logic";
import type { Item } from "./types";

/** One entry the server read off the photo. Nothing is added to the list until the user confirms it. */
export interface ScanSuggestion {
  name: string;
  quantity: number | null;
  /** The reader was not sure about this line: it starts unticked and highlighted until the user checks it. */
  unclear?: boolean;
}

/** An editable line of the review screen (`quantity` stays text, like the item form). */
export interface ReviewRow {
  key: number;
  name: string;
  quantity: string;
  checked: boolean;
  /** Still doubtful: cleared when the user edits the name or ticks the row (their decision). */
  unclear: boolean;
}

export type RowStatus = "new" | "update_quantity" | "exists" | "purchased" | "empty" | "invalid_quantity";

const asExisting = (items: Item[]): ExistingItem[] => items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, purchased: i.purchased }));

/** What would happen to this row against the current list (same duplicate rules as adding by hand). */
export function rowStatus(items: Item[], row: Pick<ReviewRow, "name" | "quantity">): RowStatus {
  const name = row.name.trim();
  if (!name) return "empty";
  const quantity = parseQuantityInput(row.quantity);
  if (quantity === undefined) return "invalid_quantity";
  const d = decideAdd(asExisting(items), { name, quantity });
  return d.action === "create" ? "new" : d.action === "update_quantity" ? "update_quantity" : d.action === "warn_exists" ? "exists" : "purchased";
}

/** Rows start ticked only when they would add something and the reader was sure of them. */
export function initialRows(suggestions: ScanSuggestion[], items: Item[]): ReviewRow[] {
  return suggestions.map((s, key) => {
    const row = { key, name: s.name, quantity: s.quantity === null ? "" : String(s.quantity) };
    const status = rowStatus(items, row);
    const unclear = s.unclear === true;
    return { ...row, unclear, checked: !unclear && (status === "new" || status === "update_quantity") };
  });
}

export interface AddPlan {
  /** Items to queue through the normal add path (the server merges quantities of same-name items). */
  add: { name: string; quantity: number | null }[];
  created: number;
  updated: number;
  /** Ticked rows that were not queued: already on the list, already bought, or the list is full. */
  skipped: number;
}

/**
 * Turns the ticked rows into adds, applying the same rules as adding by hand: duplicates by name (also between rows of
 * the same photo), the larger quantity wins, and new items stop at the group cap.
 */
export function planAdds(rows: ReviewRow[], items: Item[], cap: number = GROUP_LIMITS.items): AddPlan {
  const known = asExisting(items);
  let live = items.length;
  const plan: AddPlan = { add: [], created: 0, updated: 0, skipped: 0 };
  for (const r of rows) {
    if (!r.checked) continue;
    const name = r.name.trim();
    const quantity = parseQuantityInput(r.quantity);
    if (!name || quantity === undefined) {
      plan.skipped++;
      continue;
    }
    const d = decideAdd(known, { name, quantity });
    if (d.action === "create") {
      if (live >= cap) {
        plan.skipped++;
        continue;
      }
      live++;
      known.push({ id: `scan-${r.key}`, name, quantity, purchased: false });
      plan.add.push({ name, quantity });
      plan.created++;
    } else if (d.action === "update_quantity") {
      const hit = known.find((k) => k.id === d.itemId);
      if (hit) hit.quantity = d.quantity;
      plan.add.push({ name, quantity });
      plan.updated++;
    } else plan.skipped++;
  }
  return plan;
}

/** Scales (width, height) down so the longer side is at most `max`; never scales up. */
export function fitSize(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const MAX_SIDE = 2048; // handwriting needs the detail; the loop below still shrinks it until the server accepts it
const MAX_BYTES = 600_000; // the server accepts 700 KB

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/**
 * Shrinks a phone photo to a JPEG the server accepts. Redrawing it on a canvas also drops the photo's metadata (location,
 * camera, time), so only the picture itself leaves the device.
 */
export async function shrinkImage(file: Blob): Promise<{ mediaType: "image/jpeg"; data: string }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ApiError(400, "invalid_image"); // not an image, or a format this browser cannot read
  }
  try {
    for (let side = MAX_SIDE, attempt = 0; attempt < 5; attempt++, side = Math.round(side * 0.75)) {
      const { width, height } = fitSize(bitmap.width, bitmap.height, side);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#fff"; // JPEG has no transparency
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.8));
      if (blob && blob.size <= MAX_BYTES) return { mediaType: "image/jpeg", data: await toBase64(blob) };
    }
  } finally {
    bitmap.close();
  }
  throw new ApiError(413, "image_too_large");
}
