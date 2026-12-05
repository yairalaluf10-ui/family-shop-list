/** One emoji per predefined category (a display choice; not stored). Custom categories get a tag. */
const ICONS: Record<string, string> = {
  produce: "🍎",
  dairy: "🥛",
  meat_fish: "🥩",
  bakery: "🍞",
  pantry: "🥫",
  frozen: "🧊",
  drinks: "🥤",
  snacks: "🍫",
  cleaning: "🧼",
  hygiene: "🧴",
  other: "📦",
};

export const CUSTOM_CATEGORY_ICON = "🏷️";

export function categoryIcon(key: string, isCustom = false): string {
  if (isCustom) return CUSTOM_CATEGORY_ICON;
  return ICONS[key] ?? CUSTOM_CATEGORY_ICON;
}

export const predefinedIconKeys = Object.keys(ICONS);
