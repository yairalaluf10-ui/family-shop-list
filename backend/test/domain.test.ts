import { describe, expect, it } from "vitest";
import { classify } from "../src/domain/classify.js";
import { decideAdd, type ExistingItem } from "../src/domain/duplicates.js";
import { applyChange, type ItemState } from "../src/domain/merge.js";
import { maxQuantity, normalizeName, parseQuantity } from "../src/domain/normalize.js";

describe("normalize", () => {
  it("trims, collapses spaces and ignores case", () => {
    expect(normalizeName("  Milk   2% ")).toBe("milk 2%");
    expect(normalizeName("MILK")).toBe(normalizeName("milk"));
  });
  it("parses optional numeric quantity", () => {
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity(undefined)).toBeNull();
    expect(parseQuantity("3")).toBe(3);
    expect(parseQuantity("abc")).toBeUndefined();
    expect(parseQuantity(-1)).toBeUndefined();
  });
  it("max quantity never sums", () => {
    expect(maxQuantity(2, 5)).toBe(5);
    expect(maxQuantity(5, 2)).toBe(5);
    expect(maxQuantity(null, 3)).toBe(3);
    expect(maxQuantity(null, null)).toBeNull();
  });
});

describe("classify", () => {
  it("classifies Hebrew and English", () => {
    expect(classify("חלב")).toBe("dairy");
    expect(classify("Milk")).toBe("dairy");
    expect(classify("עגבניות שרי")).toBe("produce");
    expect(classify("הלחם")).toBe("bakery");
  });
  it("prefers multi-word keywords", () => {
    expect(classify("תפוחי אדמה")).toBe("produce");
    expect(classify("toilet paper")).toBe("hygiene");
    expect(classify("נייר טואלט")).toBe("hygiene");
  });
  it("oils go to pantry even when the name contains a fruit or vegetable", () => {
    for (const n of ["שמן אבוקדו", "השמן אבוקדו", "שמן קוקוס", "שמן קנולה", "שמן שומשום", "שמן לימון", "avocado oil", "Coconut Oil"]) expect(classify(n), n).toBe("pantry");
    expect(classify("שמן זית")).toBe("pantry");
    expect(classify("אבוקדו")).toBe("produce"); // the fruit itself is unchanged
    expect(classify("לימון")).toBe("produce");
  });
  it("falls back to Other", () => {
    expect(classify("xyzzy")).toBe("other");
    expect(classify("   ")).toBe("other");
  });
});

describe("duplicates", () => {
  const item = (o: Partial<ExistingItem>): ExistingItem => ({ id: "1", name: "Milk", quantity: 2, purchased: false, ...o });

  it("creates when no match", () => {
    expect(decideAdd([item({})], { name: "Bread", quantity: null })).toEqual({ action: "create" });
  });
  it("same quantity on active item -> warn", () => {
    expect(decideAdd([item({})], { name: "  milk ", quantity: 2 })).toEqual({ action: "warn_exists", itemId: "1" });
  });
  it("different quantity -> keep the larger, do not add", () => {
    expect(decideAdd([item({ quantity: 2 })], { name: "MILK", quantity: 5 })).toEqual({ action: "update_quantity", itemId: "1", quantity: 5 });
    expect(decideAdd([item({ quantity: 5 })], { name: "milk", quantity: 2 })).toEqual({ action: "warn_exists", itemId: "1" });
  });
  it("purchased match -> warn and offer restore", () => {
    expect(decideAdd([item({ purchased: true })], { name: "milk", quantity: 1 })).toEqual({ action: "warn_purchased", itemId: "1", offerRestore: true });
  });
  it("active beats purchased; deleted ignored", () => {
    const items = [item({ id: "p", purchased: true }), item({ id: "a" })];
    expect(decideAdd(items, { name: "milk", quantity: 2 })).toEqual({ action: "warn_exists", itemId: "a" });
    expect(decideAdd([item({ deleted: true })], { name: "milk", quantity: 2 })).toEqual({ action: "create" });
  });
});

describe("merge / sync conflicts", () => {
  const base: ItemState = { name: "Milk", quantity: 2, category: "dairy", purchased: false, deletedAt: null, nameTs: 100, categoryTs: 100, purchasedTs: 100 };

  it("name: last change wins, regardless of arrival order", () => {
    const a = applyChange(base, { ts: 200, name: "Oat milk" });
    expect(applyChange(a, { ts: 150, name: "Soy milk" }).name).toBe("Oat milk"); // older change arrives later
    expect(applyChange(a, { ts: 300, name: "Soy milk" }).name).toBe("Soy milk");
  });
  it("category: last change wins", () => {
    const a = applyChange(base, { ts: 200, category: "drinks" });
    expect(applyChange(a, { ts: 150, category: "pantry" }).category).toBe("drinks");
  });
  it("quantity: concurrent edits keep the larger", () => {
    const server = { ...base, quantity: 5 }; // someone already moved 2 -> 5
    expect(applyChange(server, { ts: 200, quantity: 3, baseQuantity: 2 }).quantity).toBe(5);
    expect(applyChange(server, { ts: 200, quantity: 9, baseQuantity: 2 }).quantity).toBe(9);
  });
  it("quantity: non-conflicting edit applies, including lowering", () => {
    expect(applyChange(base, { ts: 200, quantity: 1, baseQuantity: 2 }).quantity).toBe(1);
  });
  it("delete wins over a later or earlier edit", () => {
    const deleted = applyChange(base, { ts: 200, deleted: true });
    expect(deleted.deletedAt).toBe(200);
    const edited = applyChange(deleted, { ts: 999, name: "Zombie", quantity: 7, baseQuantity: 2 });
    expect(edited).toEqual(deleted);
    // edit first, then delete arrives: still deleted
    const e = applyChange(base, { ts: 300, name: "X" });
    expect(applyChange(e, { ts: 250, deleted: true }).deletedAt).toBe(250);
  });
  it("purchase / restore is last-write-wins", () => {
    const bought = applyChange(base, { ts: 200, purchased: true });
    expect(applyChange(bought, { ts: 150, purchased: false }).purchased).toBe(true);
    expect(applyChange(bought, { ts: 250, purchased: false }).purchased).toBe(false);
  });
});
