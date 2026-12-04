/** Normalize an item name for duplicate detection: trim, collapse inner spaces, ignore letter case. */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Display name for storage: trimmed with inner whitespace collapsed (case preserved). */
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export type Quantity = number | null;

/** Parse an optional quantity ("" / undefined -> null). Returns undefined if invalid (not a non-negative number). */
export function parseQuantity(input: unknown): Quantity | undefined {
  if (input === null || input === undefined || input === "") return null;
  const n = typeof input === "number" ? input : Number(String(input).trim());
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

/** The larger of two quantities. A number beats "no quantity". Never adds them together. */
export function maxQuantity(a: Quantity, b: Quantity): Quantity {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}
