import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PREDEFINED_CATEGORIES } from "../src/domain/categories.js";
import { classify } from "../src/domain/classify.js";

type Row = { name: string; category: string };
const rows: Row[] = JSON.parse(readFileSync(new URL("./classification-set.json", import.meta.url), "utf8"));

describe("classification set (200 items)", () => {
  it("is well formed: 200 unique names, valid categories", () => {
    expect(rows).toHaveLength(200);
    expect(new Set(rows.map((r) => r.name)).size).toBe(200);
    const keys = new Set<string>(PREDEFINED_CATEGORIES.map((c) => c.key));
    for (const r of rows) expect(keys.has(r.category), r.name).toBe(true);
  });

  it("keeps the dictionary classifier at or above the measured baseline", () => {
    const ok = rows.filter((r) => classify(r.name) === r.category).length;
    // Baseline measured on 2026-12-10: 93/200. The guard only stops regressions; it is not a quality target.
    expect(ok).toBeGreaterThanOrEqual(93);
  });
});
