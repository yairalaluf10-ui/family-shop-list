import type { Item, Snapshot } from "./types";

const TOKEN = /^[0-9a-f]{48}$/i;

/** Accepts a full group link, a path like /g/<token>, or a bare token. */
export function parseToken(input: string): string | null {
  const text = input.trim();
  if (TOKEN.test(text)) return text.toLowerCase();
  const m = text.match(/\/g\/([0-9a-f]{48})(?:[/?#]|$)/i);
  return m ? m[1]!.toLowerCase() : null;
}

/** Route inside the app for an incoming link (App Link / Universal Link / pasted URL), or null if it is not a group link. */
export function routeForUrl(url: string): string | null {
  const t = parseToken(url);
  return t ? `/g/${t}` : null;
}

/** Base for links we hand out. In the native shell location.origin is https://localhost, so a public URL must be configured. */
export function publicOrigin(configured: string | undefined, current: string): string {
  const c = (configured ?? "").trim().replace(/\/+$/, "");
  return /^https:\/\/[^/\s]+$/.test(c) ? c : current;
}

export function categoryLabel(key: string, categories: Snapshot["categories"]): string {
  return categories.predefined.find((c) => c.key === key)?.he ?? key;
}

const collator = new Intl.Collator("he");
const OTHER_KEY = "other";

export interface CategoryGroup {
  key: string;
  label: string;
  items: Item[];
}

/** Active items grouped by category: only non-empty categories, categories and items sorted alphabetically. */
export function groupActive(items: Item[], categories: Snapshot["categories"]): CategoryGroup[] {
  const byKey = new Map<string, Item[]>();
  for (const i of items) {
    if (i.purchased) continue;
    byKey.set(i.category, [...(byKey.get(i.category) ?? []), i]);
  }
  return [...byKey.entries()]
    .map(([key, list]) => ({
      key,
      label: categoryLabel(key, categories),
      items: [...list].sort((a, b) => collator.compare(a.name, b.name)),
    }))
    .sort((a, b) => {
      // "Other" always goes last; the rest are alphabetical.
      const rank = (g: CategoryGroup) => (g.key === OTHER_KEY ? 1 : 0);
      return rank(a) - rank(b) || collator.compare(a.label, b.label);
    });
}

export function purchasedItems(items: Item[]): Item[] {
  return items.filter((i) => i.purchased).sort((a, b) => collator.compare(a.name, b.name));
}

/** Parse the optional quantity field: "" -> null, invalid -> undefined. */
export function parseQuantityInput(text: string): number | null | undefined {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? n : undefined;
}
