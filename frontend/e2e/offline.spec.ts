import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { addItem, createGroup, joinAs, uniq } from "./helpers";

const ctxOpts = { locale: "he-IL", viewport: { width: 390, height: 844 } };
const item = (page: Page, name: string) => page.locator(".item", { has: page.locator(".item-name", { hasText: new RegExp(`^${name}$`) }) });
const refocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

async function editQty(page: Page, name: string, qty: string) {
  await item(page, name).locator(".item-body").click();
  const sheet = page.getByRole("dialog", { name: "עריכת פריט" });
  await sheet.getByLabel("כמות (אופציונלי)").fill(qty);
  await sheet.getByRole("button", { name: "שמור" }).click();
  await expect(sheet).toBeHidden();
}

async function member(browser: import("@playwright/test").Browser, url: string, who: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  await joinAs(page, url, who);
  await expect(page.locator(".topbar-title")).toBeVisible();
  return { ctx, page };
}

test.describe("offline", () => {
  test("changes made offline show immediately with a banner, then sync on reconnect to other members", async ({ page, context, browser }) => {
    const url = await createGroup(page, uniq("אופליין"), "דנה");
    await addItem(page, "חלב");
    const other = await member(browser, url, "רון");
    await expect(item(other.page, "חלב")).toBeVisible();

    await context.setOffline(true);
    await addItem(page, "לחם", { quantity: "2" });
    await page.getByRole("checkbox", { name: "סמן חלב כנרכש" }).click();
    await expect(item(page, "לחם")).toBeVisible(); // shown immediately, not waiting for the network
    await expect(page.getByRole("region", { name: /נרכשו/ })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "אין חיבור" })).toContainText("2 שינויים");
    await refocus(other.page);
    await expect(item(other.page, "לחם")).toHaveCount(0); // nothing reached the server yet

    await context.setOffline(false);
    await expect(page.getByRole("status").filter({ hasText: "אין חיבור" })).toHaveCount(0);
    await expect(page.locator(".sync-banner")).toHaveCount(0);
    await refocus(other.page);
    await expect(item(other.page, "לחם")).toBeVisible();
    await expect(other.page.getByRole("region", { name: /נרכשו/ }).locator(".item-name", { hasText: /^חלב$/ })).toBeVisible();
    await other.ctx.close();
  });

  test("removing from this device while offline warns about unsynced changes; cancelling keeps them and they sync later", async ({ page, context, browser }) => {
    const url = await createGroup(page, uniq("הסרה-אופליין"), "דנה");
    await addItem(page, "חלב");
    const open = async () => {
      await page.getByRole("button", { name: "תפריט" }).click();
      await page.getByRole("menuitem", { name: "הסר מהמכשיר הזה" }).click();
    };
    const dialog = page.getByRole("alertdialog");

    // online and fully synced: no warning
    await open();
    await expect(dialog.getByText("שעדיין לא סונכרנ")).toHaveCount(0);
    await dialog.getByRole("button", { name: "ביטול" }).click();

    // offline with one unsynced change: singular warning
    await context.setOffline(true);
    await addItem(page, "לחם");
    await open();
    await expect(dialog.getByText("שינוי אחד שעדיין לא סונכרן יאבד")).toBeVisible();
    await dialog.getByRole("button", { name: "ביטול" }).click();

    // two unsynced changes: plural warning, and the confirm button is styled as dangerous
    await page.getByRole("checkbox", { name: "סמן חלב כנרכש" }).click();
    await open();
    await expect(dialog.getByText("2 שינויים שעדיין לא סונכרנו יאבדו")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "הסר", exact: true })).toHaveClass(/btn-danger/);
    await dialog.getByRole("button", { name: "ביטול" }).click();

    // cancelling lost nothing: the changes are still pending and reach the server on reconnect
    await expect(page.getByRole("status").filter({ hasText: "אין חיבור" })).toContainText("2 שינויים");
    await context.setOffline(false);
    await expect(page.locator(".sync-banner")).toHaveCount(0);
    const other = await member(browser, url, "רון");
    await expect(item(other.page, "לחם")).toBeVisible();
    await expect(other.page.getByRole("region", { name: /נרכשו/ }).locator(".item-name", { hasText: /^חלב$/ })).toBeVisible();
    await other.ctx.close();
  });

  test("the app reopens offline from the cache and still shows the list and accepts changes", async ({ page, context }) => {
    await createGroup(page, uniq("מטמון"), "דנה");
    await addItem(page, "חלב");
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload(); // let the service worker take control
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);

    await context.setOffline(true);
    await page.reload();
    await expect(item(page, "חלב")).toBeVisible();
    await addItem(page, "ביצים");
    await expect(item(page, "ביצים")).toBeVisible();

    await page.reload(); // offline change survives another reload
    await expect(item(page, "ביצים")).toBeVisible();
    await context.setOffline(false);
    await expect(page.locator(".sync-banner")).toHaveCount(0);
    await page.reload();
    await expect(item(page, "ביצים")).toBeVisible();
  });

  test("concurrent offline quantity edits keep the larger value on both devices", async ({ page, browser }) => {
    const url = await createGroup(page, uniq("כמות-מקבילית"), "דנה");
    await addItem(page, "חלב", { quantity: "2" });
    const b = await member(browser, url, "רון");
    await expect(item(b.page, "חלב")).toBeVisible();

    await page.context().setOffline(true);
    await b.ctx.setOffline(true);
    await editQty(page, "חלב", "5");
    await editQty(b.page, "חלב", "3");
    await b.ctx.setOffline(false);
    await expect(b.page.locator(".sync-banner")).toHaveCount(0);
    await page.context().setOffline(false);
    await expect(page.locator(".sync-banner")).toHaveCount(0);

    await refocus(page);
    await refocus(b.page);
    await expect(item(page, "חלב").locator(".qty")).toHaveText("5");
    await expect(item(b.page, "חלב").locator(".qty")).toHaveText("5");
    await b.ctx.close();
  });

  test("delete wins over an offline edit and the editor is told", async ({ page, browser }) => {
    const url = await createGroup(page, uniq("מחיקה-מנצחת"), "דנה");
    await addItem(page, "חלב");
    const b = await member(browser, url, "רון");
    await expect(item(b.page, "חלב")).toBeVisible();

    await b.ctx.setOffline(true);
    await editQty(b.page, "חלב", "9");
    await item(page, "חלב").locator(".item-body").click();
    await page.getByRole("dialog", { name: "עריכת פריט" }).getByRole("button", { name: "מחק" }).click();
    await expect(item(page, "חלב")).toHaveCount(0);

    await b.ctx.setOffline(false);
    await expect(b.page.getByText("הפריט נמחק על ידי מישהו אחר")).toBeVisible();
    await expect(item(b.page, "חלב")).toHaveCount(0);
    await b.ctx.close();
  });

  test("a group deleted while a member is offline: their queued change is discarded and the link is dead", async ({ page, browser }) => {
    const url = await createGroup(page, uniq("נמחקה-באופליין"), "דנה");
    const b = await member(browser, url, "רון");

    await b.ctx.setOffline(true);
    await addItem(b.page, "חלב");
    await page.getByRole("button", { name: "תפריט" }).click();
    await page.getByRole("menuitem", { name: "מחק קבוצה" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "מחק קבוצה" }).click();
    await expect(page).toHaveURL(/\/$/);

    await b.ctx.setOffline(false);
    await expect(b.page.getByText("הקבוצה נמחקה או שהקישור אינו תקף")).toBeVisible();
    await b.page.goto(url);
    await expect(b.page.getByText("הקבוצה נמחקה או שהקישור אינו תקף")).toBeVisible();
    await b.ctx.close();
  });
});
