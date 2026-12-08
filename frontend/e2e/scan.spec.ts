import { expect, test, type Page } from "@playwright/test";
import { addItem, createGroup, uniq } from "./helpers";

// A real 1x1 PNG: the page shrinks it to a JPEG on a canvas before it is sent.
const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const photo = { name: "list.png", mimeType: "image/png", buffer: PNG_1PX };
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" };

/** Answers the scan call with a canned reply (the real service is never called from e2e) and records what was sent. */
async function mockScan(page: Page, reply: { status?: number; body: object }) {
  const sent: { mediaType?: string; image?: string }[] = [];
  await page.route("**/g/*/scan", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    sent.push(req.postDataJSON());
    return route.fulfill({ status: reply.status ?? 200, headers: cors, contentType: "application/json", body: JSON.stringify(reply.body) });
  });
  return sent;
}

async function openScan(page: Page) {
  await page.getByRole("button", { name: "תפריט" }).click();
  await page.getByRole("menuitem", { name: /סריקת רשימה מתמונה/ }).click();
  const sheet = page.getByRole("dialog", { name: "סריקת רשימה מתמונה" });
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe("scan a photographed list", () => {
  test("tells the user where the photo goes before anything is sent, and says so when scanning is not available", async ({ page }) => {
    await createGroup(page, uniq("סריקה"), "דנה");
    const sheet = await openScan(page);
    await expect(sheet.getByText(/OpenAI/)).toBeVisible();
    await expect(sheet.getByText(/לא נשמרת אצלנו/)).toBeVisible();
    // this e2e backend has no scan key: the real endpoint answers 503
    await sheet.locator('input[type="file"]').setInputFiles(photo);
    await expect(sheet.getByRole("alert")).toHaveText("סריקת תמונות אינה זמינה כרגע");
    await expect(sheet.getByRole("button", { name: "צילום או בחירת תמונה" })).toBeVisible();
  });

  test("review: nothing is added until confirmed; duplicates are flagged; names can be fixed; the photo is sent as a shrunken JPEG", async ({ page }) => {
    await createGroup(page, uniq("סריקה"), "דנה");
    await addItem(page, "חלב", { quantity: "2" });
    const sent = await mockScan(page, {
      body: {
        items: [
          { name: "ביצים", quantity: 12 },
          { name: "חלב", quantity: 2 },
          { name: "עגבניות", quantity: null },
          { name: "קפה", quantity: null },
        ],
      },
    });
    const sheet = await openScan(page);
    await sheet.locator('input[type="file"]').setInputFiles(photo);

    // review screen
    await expect(sheet.getByRole("button", { name: "סריקה חוזרת" })).toBeVisible();
    await expect(sheet.locator(".scan-row")).toHaveCount(4);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.mediaType).toBe("image/jpeg");
    expect(sent[0]!.image!.startsWith("/9j/")).toBe(true); // JPEG magic: re-encoded on a canvas, so no photo metadata
    await expect(page.locator(".item-name", { hasText: "ביצים" })).toHaveCount(0); // not added yet

    const milk = sheet.locator(".scan-row", { has: page.locator('input[value="חלב"]') });
    await expect(milk.getByRole("checkbox")).not.toBeChecked();
    await expect(milk.getByText("כבר ברשימה")).toBeVisible();

    await sheet.locator(".scan-row", { has: page.locator('input[value="קפה"]') }).getByRole("checkbox").uncheck();
    await sheet.locator('input[value="עגבניות"]').fill("עגבניות שרי");
    await expect(sheet.getByRole("button", { name: "הוסף 2 פריטים" })).toBeVisible();
    await sheet.getByRole("button", { name: "הוסף 2 פריטים" }).click();

    await expect(sheet).toBeHidden();
    await expect(page.getByText("נוספו 2 פריטים")).toBeVisible();
    await expect(page.locator(".item-name", { hasText: "ביצים" })).toBeVisible();
    await expect(page.locator(".item-name", { hasText: "עגבניות שרי" })).toBeVisible();
    await expect(page.locator(".item-name", { hasText: "קפה" })).toHaveCount(0);
    // classified like any hand-added item
    await expect(page.locator("section", { has: page.getByRole("heading", { name: /פירות וירקות/ }) }).locator(".item-name", { hasText: "עגבניות שרי" })).toBeVisible();
  });

  test("lines the reader was unsure of are highlighted, start unticked, and are added only after the user decides", async ({ page }) => {
    await createGroup(page, uniq("סריקה"), "דנה");
    await mockScan(page, {
      body: {
        items: [
          { name: "לחם", quantity: null },
          { name: "יוגורט", quantity: null, unclear: true },
          { name: "עוף", quantity: null, unclear: true },
        ],
      },
    });
    const sheet = await openScan(page);
    await sheet.locator('input[type="file"]').setInputFiles(photo);
    const row = (name: string) => sheet.locator(".scan-row", { has: page.locator(`input[value="${name}"]`) });

    await expect(sheet.getByText(/שורות בצהוב נקראו בלי ביטחון/)).toBeVisible();
    await expect(row("לחם").getByRole("checkbox")).toBeChecked();
    for (const n of ["יוגורט", "עוף"]) {
      await expect(row(n)).toHaveClass(/scan-row--unclear/);
      await expect(row(n).getByRole("checkbox")).not.toBeChecked();
      await expect(row(n).getByText("לא ברור, בדקו שורה זו")).toBeVisible();
    }
    await expect(sheet.getByRole("button", { name: "הוסף פריט אחד" })).toBeVisible(); // only the sure line

    await row("יוגורט").getByRole("checkbox").check(); // the user checked it against the list: accepted as read
    await expect(row("יוגורט")).not.toHaveClass(/scan-row--unclear/);
    await row("עוף").locator(".scan-name").fill("אוכל לכלב"); // the user fixed the word
    await expect(row("אוכל לכלב")).not.toHaveClass(/scan-row--unclear/);
    await row("אוכל לכלב").getByRole("checkbox").check();
    await expect(sheet.getByRole("button", { name: "הוסף 3 פריטים" })).toBeVisible();
    await sheet.getByRole("button", { name: "הוסף 3 פריטים" }).click();
    await expect(page.locator(".item-name", { hasText: "אוכל לכלב" })).toBeVisible();
    await expect(page.locator(".item-name", { hasText: "עוף" })).toHaveCount(0); // the wrong guess never got in
  });

  test("a bigger quantity on the photo updates the existing item (never sums)", async ({ page }) => {
    await createGroup(page, uniq("סריקה"), "דנה");
    await addItem(page, "חלב", { quantity: "2" });
    await mockScan(page, { body: { items: [{ name: "חלב", quantity: 5 }] } });
    const sheet = await openScan(page);
    await sheet.locator('input[type="file"]').setInputFiles(photo);
    await expect(sheet.getByText("הכמות תתעדכן")).toBeVisible();
    await sheet.getByRole("button", { name: "הוסף פריט אחד" }).click();
    await expect(page.getByText("כמות אחת עודכנה")).toBeVisible();
    await expect(page.locator(".item", { hasText: "חלב" })).toContainText("5");
    await expect(page.locator(".item-name", { hasText: "חלב" })).toHaveCount(1);
  });

  test("an empty result, a file that is not an image and server errors each show a clear message", async ({ page }) => {
    await createGroup(page, uniq("סריקה"), "דנה");
    await mockScan(page, { body: { items: [] } });
    let sheet = await openScan(page);
    await sheet.locator('input[type="file"]').setInputFiles(photo);
    await expect(sheet.getByRole("alert")).toContainText("לא זוהו פריטים בתמונה");

    await sheet.locator('input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not an image") });
    await expect(sheet.getByRole("alert")).toContainText("אי אפשר לקרוא את התמונה");

    await page.unroute("**/g/*/scan");
    await mockScan(page, { status: 429, body: { error: "scan_budget" } });
    await sheet.locator('input[type="file"]').setInputFiles(photo);
    await expect(sheet.getByRole("alert")).toContainText("למכסה היומית");

    await page.unroute("**/g/*/scan");
    await mockScan(page, { status: 502, body: { error: "scan_failed" } });
    await sheet.locator('input[type="file"]').setInputFiles(photo);
    await expect(sheet.getByRole("alert")).toContainText("הסריקה נכשלה");
    await sheet.getByRole("button", { name: "ביטול" }).click();
    await expect(sheet).toBeHidden();
    sheet = page.getByRole("dialog", { name: "סריקת רשימה מתמונה" });
    await expect(sheet).toHaveCount(0);
  });
});
