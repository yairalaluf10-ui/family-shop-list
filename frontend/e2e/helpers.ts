import { expect, type Locator, type Page } from "@playwright/test";

export const uniq = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export async function createGroup(page: Page, groupName: string, displayName: string) {
  await page.goto("/");
  await page.getByLabel("שם הקבוצה").fill(groupName);
  await page.getByLabel("השם שלך").fill(displayName);
  await page.getByRole("button", { name: "צור קבוצה" }).click();
  await expect(page.getByRole("heading", { name: groupName, level: 1 })).toBeVisible();
  return page.url();
}

/** Options are shown as "<icon> <name>", so match by the name part. */
export async function pickCategory(sheet: Locator, name: string) {
  const label = await sheet.getByLabel("קטגוריה").locator("option").filter({ hasText: name }).first().textContent();
  await sheet.getByLabel("קטגוריה").selectOption({ label: label! });
}

export async function addItem(page: Page, name: string, opts: { quantity?: string; category?: string } = {}) {
  await page.getByRole("button", { name: "הוספת פריט" }).click();
  const sheet = page.getByRole("dialog", { name: "הוספת פריט" });
  await sheet.getByLabel("שם הפריט").fill(name);
  if (opts.quantity) await sheet.getByLabel("כמות (אופציונלי)").fill(opts.quantity);
  if (opts.category) await sheet.getByLabel("קטגוריה").pickCategory(sheet, opts.category);
  await sheet.getByRole("button", { name: "הוסף", exact: true }).click();
  await expect(sheet).toBeHidden();
}

export const joinAs = async (page: Page, url: string, displayName: string) => {
  await page.goto(url);
  await page.getByLabel("השם שלך").fill(displayName);
  await page.getByRole("button", { name: "המשך" }).click();
};
