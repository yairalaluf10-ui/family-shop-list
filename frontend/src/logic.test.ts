import { describe, expect, it } from "vitest";
import { groupActive, parseQuantityInput, parseToken, purchasedItems } from "./logic";
import type { Item, Snapshot } from "./types";

const cats: Snapshot["categories"] = {
  predefined: [
    { key: "dairy", he: "מוצרי חלב", en: "Dairy" },
    { key: "produce", he: "פירות וירקות", en: "Produce" },
    { key: "other", he: "אחר", en: "Other" },
  ],
  custom: ["חיות מחמד"],
};
const item = (o: Partial<Item>): Item => ({ id: o.name ?? "x", name: "x", quantity: null, category: "other", purchased: false, ...o });

describe("parseToken", () => {
  const token = "a".repeat(48);
  it("accepts links, paths and bare tokens", () => {
    expect(parseToken(`https://app.example.com/g/${token}`)).toBe(token);
    expect(parseToken(`/g/${token}?x=1`)).toBe(token);
    expect(parseToken(`  ${token}  `)).toBe(token);
  });
  it("rejects garbage", () => {
    expect(parseToken("")).toBeNull();
    expect(parseToken("hello")).toBeNull();
    expect(parseToken(`/g/${"a".repeat(47)}`)).toBeNull();
    expect(parseToken(`/g/${token}x`)).toBeNull();
  });
});

describe("groupActive", () => {
  it("groups by category, hides empty ones and purchased items, sorts alphabetically", () => {
    const groups = groupActive(
      [
        item({ name: "עגבניות", category: "produce" }),
        item({ name: "בננות", category: "produce" }),
        item({ name: "חלב", category: "dairy" }),
        item({ name: "אוכל לכלב", category: "חיות מחמד" }),
        item({ name: "נרכש", category: "other", purchased: true }),
      ],
      cats,
    );
    expect(groups.map((g) => g.label)).toEqual(["חיות מחמד", "מוצרי חלב", "פירות וירקות"]);
    expect(groups.find((g) => g.key === "produce")!.items.map((i) => i.name)).toEqual(["בננות", "עגבניות"]);
    expect(groups.some((g) => g.key === "other")).toBe(false);
  });
  it("returns nothing for an empty list", () => {
    expect(groupActive([], cats)).toEqual([]);
  });
  it("handles very long names without losing items", () => {
    const long = "א".repeat(100);
    expect(groupActive([item({ name: long, category: "dairy" })], cats)[0]!.items[0]!.name).toBe(long);
  });
});

describe("purchasedItems / quantity input", () => {
  it("lists purchased items sorted", () => {
    expect(purchasedItems([item({ name: "ב", purchased: true }), item({ name: "א", purchased: true }), item({ name: "ג" })]).map((i) => i.name)).toEqual(["א", "ב"]);
  });
  it("parses the optional numeric quantity", () => {
    expect(parseQuantityInput("")).toBeNull();
    expect(parseQuantityInput(" 3 ")).toBe(3);
    expect(parseQuantityInput("2.5")).toBe(2.5);
    expect(parseQuantityInput("abc")).toBeUndefined();
    expect(parseQuantityInput("-1")).toBeUndefined();
    expect(parseQuantityInput("1000001")).toBeUndefined();
  });
});
