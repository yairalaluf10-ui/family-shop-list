import { describe, expect, it } from "vitest";
import { CUSTOM_CATEGORY_ICON, categoryIcon, predefinedIconKeys } from "./categoryIcons";
import { PREDEFINED_CATEGORIES } from "./domain/categories";

describe("category icons", () => {
  it("every predefined category has its own icon", () => {
    const icons = PREDEFINED_CATEGORIES.map((c) => categoryIcon(c.key));
    expect(icons.every((i) => i && i !== CUSTOM_CATEGORY_ICON)).toBe(true);
    expect(new Set(icons).size).toBe(icons.length);
  });
  it("has no icon for a key that is not a category", () => {
    expect(predefinedIconKeys.every((k) => PREDEFINED_CATEGORIES.some((c) => c.key === k))).toBe(true);
  });
  it("custom and unknown categories get the tag icon", () => {
    expect(categoryIcon("dairy", true)).toBe(CUSTOM_CATEGORY_ICON);
    expect(categoryIcon("my category")).toBe(CUSTOM_CATEGORY_ICON);
  });
});
