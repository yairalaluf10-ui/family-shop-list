import { expect, test } from "@playwright/test";
import { addItem, createGroup, joinAs, pickCategory, uniq } from "./helpers";

test.describe("home", () => {
  test("is Hebrew and right-to-left", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "he");
    await expect(page.getByRole("heading", { name: "רשימת קניות משותפת", level: 1 })).toBeVisible();
  });

  test("group name and display name are required", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "צור קבוצה" }).click();
    await expect(page.getByText("שדה חובה")).toHaveCount(2);
    await expect(page).toHaveURL(/\/$/);
  });

  test("an invalid link is rejected", async ({ page }) => {
    await page.goto("/");
    await page.getByPlaceholder("הדבק קישור לקבוצה").fill("not a link");
    await page.getByRole("button", { name: "הצטרף" }).click();
    await expect(page.getByText("הקישור לא תקין")).toBeVisible();
  });

  test("the display name is remembered and the group is listed on this device", async ({ page }) => {
    const group = uniq("זכרון");
    await createGroup(page, group, "דנה");
    await page.getByRole("link", { name: "חזרה" }).click();
    await expect(page.getByLabel("השם שלך")).toHaveValue("דנה");
    await expect(page.getByRole("link", { name: group })).toBeVisible();
  });
});

test.describe("items", () => {
  test("groups by category, only non-empty, alphabetical, with who added it", async ({ page }) => {
    await createGroup(page, uniq("קטגוריות"), "דנה");
    await expect(page.getByText("הרשימה ריקה")).toBeVisible();
    for (const n of ["עגבניות", "חלב", "בננות", "לחם", "xyzzy"]) await addItem(page, n);

    const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
    // each heading starts with its category icon (one per category)
    expect(headings).toEqual(["🍞לחם ומאפים", "🥛מוצרי חלב וביצים", "🍎פירות וירקות", "📦אחר"]);
    const produce = page.getByRole("region", { name: "פירות וירקות" });
    expect(await produce.locator(".item-name").allTextContents()).toEqual(["בננות", "עגבניות"]);
    await expect(produce.getByText("נוסף על ידי דנה").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "אחר" }).getByText("xyzzy")).toBeVisible();
  });

  test("duplicate handling: warning, larger quantity wins, never summed", async ({ page }) => {
    await createGroup(page, uniq("כפילויות"), "דנה");
    await addItem(page, "חלב", { quantity: "2" });
    const row = page.locator(".item", { hasText: "חלב" });
    await expect(row.locator(".qty")).toHaveText("2");

    await addItem(page, "  חלב ", { quantity: "2" });
    await expect(page.getByText("הפריט כבר קיים ברשימה")).toBeVisible();
    await expect(page.locator(".item", { hasText: "חלב" })).toHaveCount(1);

    await addItem(page, "חלב", { quantity: "5" });
    await expect(page.getByText("הכמות עודכנה ל-5")).toBeVisible();
    await expect(row.locator(".qty")).toHaveText("5");

    await addItem(page, "חלב", { quantity: "3" });
    await expect(page.getByText("הפריט כבר קיים ברשימה")).toBeVisible();
    await expect(row.locator(".qty")).toHaveText("5");
  });

  test("purchase, the Purchased section, and restoring via the duplicate warning", async ({ page }) => {
    await createGroup(page, uniq("רכישה"), "דנה");
    await addItem(page, "לחם");
    await page.getByRole("checkbox", { name: "סמן לחם כנרכש" }).click();

    const purchased = page.getByRole("region", { name: /נרכשו/ });
    await expect(purchased.locator(".item-name", { hasText: /^לחם$/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "לחם ומאפים" })).toHaveCount(0); // empty category disappears
    await expect(purchased.getByText("נוסף על ידי")).toHaveCount(0); // not shown for purchased items

    await addItem(page, "לחם");
    await expect(page.getByRole("alertdialog", { name: "הפריט כבר נרכש" })).toBeVisible();
    await page.getByRole("button", { name: "החזר לרשימה" }).click();
    await expect(page.getByRole("region", { name: "לחם ומאפים" }).locator(".item-name", { hasText: /^לחם$/ })).toBeVisible();
    await expect(page.getByRole("region", { name: /נרכשו/ })).toHaveCount(0);
  });

  test("delete all purchased with one action (with confirmation)", async ({ page }) => {
    await createGroup(page, uniq("ניקוי"), "דנה");
    for (const n of ["חלב", "לחם", "ביצים"]) await addItem(page, n);
    await page.getByRole("checkbox", { name: "סמן חלב כנרכש" }).click();
    await page.getByRole("checkbox", { name: "סמן לחם כנרכש" }).click();

    await page.getByRole("button", { name: "מחק את כל הנרכשים" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "מחק" }).click();
    await expect(page.getByRole("region", { name: /נרכשו/ })).toHaveCount(0);
    await expect(page.locator(".item-name", { hasText: /^ביצים$/ })).toBeVisible();
    await expect(page.locator(".item-name", { hasText: /^חלב$/ })).toHaveCount(0);
    await expect(page.locator(".item-name", { hasText: /^לחם$/ })).toHaveCount(0);
  });

  test("edit name, quantity and category; rename to an existing name is rejected; delete", async ({ page }) => {
    await createGroup(page, uniq("עריכה"), "דנה");
    await addItem(page, "חלב", { quantity: "1" });
    await addItem(page, "לחם");

    await page.locator(".item-body", { hasText: "חלב" }).click();
    const sheet = page.getByRole("dialog", { name: "עריכת פריט" });
    await sheet.getByLabel("שם הפריט").fill("לחם");
    await sheet.getByRole("button", { name: "שמור" }).click();
    await expect(sheet.getByText("כבר יש פריט בשם הזה")).toBeVisible();

    await sheet.getByLabel("שם הפריט").fill("חלב סויה");
    await sheet.getByLabel("כמות (אופציונלי)").fill("4");
    await pickCategory(sheet, "משקאות");
    await sheet.getByRole("button", { name: "שמור" }).click();
    const drinks = page.getByRole("region", { name: "משקאות" });
    await expect(drinks.getByText("חלב סויה")).toBeVisible();
    await expect(drinks.locator(".qty")).toHaveText("4");

    await page.locator(".item-body", { hasText: "חלב סויה" }).click();
    await page.getByRole("dialog", { name: "עריכת פריט" }).getByRole("button", { name: "מחק" }).click();
    await expect(page.getByText("חלב סויה")).toHaveCount(0);
  });

  test("clear the whole list: cancel keeps it, confirm empties it for everyone, the group stays", async ({ page, browser }) => {
    const url = await createGroup(page, uniq("ריקון"), "דנה");
    for (const n of ["חלב", "לחם", "ביצים"]) await addItem(page, n);
    await page.getByRole("checkbox", { name: "סמן לחם כנרכש" }).click();

    const clear = async () => {
      await page.getByRole("button", { name: "תפריט" }).click();
      await page.getByRole("menuitem", { name: "נקה את כל הרשימה" }).click();
    };
    // the menu explains what each removal does
    await page.getByRole("button", { name: "תפריט" }).click();
    await expect(page.getByRole("menuitem", { name: "הסר מהמכשיר הזה" })).toContainText("הקבוצה נשארת לשאר החברים");
    await expect(page.getByRole("menuitem", { name: "מחק קבוצה" })).toContainText("נמחקת לכולם");
    await page.keyboard.press("Escape");
    await clear();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("3 פריטים")).toBeVisible();
    await dialog.getByRole("button", { name: "ביטול" }).click();
    await expect(page.locator(".item-name")).toHaveCount(3);

    const ctx = await browser.newContext({ locale: "he-IL", viewport: { width: 390, height: 844 } });
    const other = await ctx.newPage();
    await joinAs(other, url, "רון");
    await expect(other.locator(".item-name")).toHaveCount(3);

    await clear();
    await dialog.getByRole("button", { name: "נקה הכול" }).click();
    await expect(page.getByText("הרשימה ריקה")).toBeVisible();
    await expect(page.getByRole("region", { name: /נרכשו/ })).toHaveCount(0);
    await other.reload();
    await expect(other.getByText("הרשימה ריקה")).toBeVisible();

    // the group and link still work: items can be added again, and the menu entry is hidden while empty
    await other.getByRole("button", { name: "תפריט" }).click();
    await expect(other.getByRole("menuitem", { name: "נקה את כל הרשימה" })).toHaveCount(0);
    await other.keyboard.press("Escape");
    await addItem(page, "חלב");
    await expect(page.locator(".item-name", { hasText: /^חלב$/ })).toBeVisible();
    await ctx.close();
  });

  test("the add-item sheet opens at the top and fills the screen, above the app bar", async ({ page }) => {
    await createGroup(page, uniq("מסך"), "דנה");
    await page.getByRole("button", { name: "הוספת פריט" }).click();
    const sheet = page.getByRole("dialog", { name: "הוספת פריט" });
    await expect(sheet).toBeVisible();
    const vp = page.viewportSize()!;
    // wait for the opening animation to finish
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.y)).toBe(0);
    expect(Math.round((await sheet.boundingBox())!.height)).toBe(vp.height);
    // the name field is reachable and not covered by the app bar
    const field = (await sheet.getByLabel("שם הפריט").boundingBox())!;
    expect(field.y).toBeGreaterThan(0);
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("form")?.getAttribute("role"), [field.x + 10, field.y + 10]);
    expect(top).toBe("dialog");
  });

  test("remove from this device asks first; the group stays for others and can be reopened by link", async ({ page, browser }) => {
    const name = uniq("הסרה");
    const url = await createGroup(page, name, "דנה");
    await addItem(page, "חלב");
    const open = async () => {
      await page.getByRole("button", { name: "תפריט" }).click();
      await page.getByRole("menuitem", { name: "הסר מהמכשיר הזה" }).click();
    };

    await open();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("בלבד")).toBeVisible();
    await dialog.getByRole("button", { name: "ביטול" }).click();
    await expect(page).toHaveURL(url);
    await expect(page.locator(".item-name", { hasText: /^חלב$/ })).toBeVisible();

    await open();
    await dialog.getByRole("button", { name: "הסר", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name })).toHaveCount(0);

    // another member still sees the group; the link still works for the one who removed it
    const ctx = await browser.newContext({ locale: "he-IL", viewport: { width: 390, height: 844 } });
    const other = await ctx.newPage();
    await joinAs(other, url, "רון");
    await expect(other.locator(".item-name", { hasText: /^חלב$/ })).toBeVisible();
    await ctx.close();
    await page.goto(url);
    await expect(page.locator(".item-name", { hasText: /^חלב$/ })).toBeVisible();
  });

  test("a quick sync neither blinks the new item out and back nor flashes the sync banner", async ({ page }) => {
    await createGroup(page, uniq("הבהוב"), "דנה");
    await addItem(page, "חלב");
    await page.evaluate(() => {
      const w = window as unknown as { __log: { seen: boolean; vanished: boolean; banner: boolean } };
      w.__log = { seen: false, vanished: false, banner: false };
      const check = () => {
        const has = [...document.querySelectorAll(".item-name")].some((e) => e.textContent === "לחם");
        if (has) w.__log.seen = true;
        else if (w.__log.seen) w.__log.vanished = true;
        if (document.querySelector(".sync-banner")) w.__log.banner = true;
      };
      new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await addItem(page, "לחם");
    await expect(page.locator(".item-name", { hasText: /^לחם$/ })).toBeVisible();
    await page.waitForTimeout(1500); // let the sync and the refetch finish
    const log = await page.evaluate(() => (window as unknown as { __log: object }).__log);
    expect(log).toEqual({ seen: true, vanished: false, banner: false });
  });

  test("quantity must be a number", async ({ page }) => {
    await createGroup(page, uniq("כמות"), "דנה");
    await page.getByRole("button", { name: "הוספת פריט" }).click();
    const sheet = page.getByRole("dialog", { name: "הוספת פריט" });
    await sheet.getByLabel("שם הפריט").fill("חלב");
    await sheet.getByLabel("כמות (אופציונלי)").fill("abc");
    await sheet.getByRole("button", { name: "הוסף", exact: true }).click();
    await expect(sheet.getByText("כמות חייבת להיות מספר חיובי")).toBeVisible();
  });

  test("a custom category is created from the sheet and shown to other members", async ({ page, browser }) => {
    const url = await createGroup(page, uniq("מותאם"), "דנה");
    await page.getByRole("button", { name: "הוספת פריט" }).click();
    const sheet = page.getByRole("dialog", { name: "הוספת פריט" });
    await sheet.getByLabel("שם הפריט").fill("אוכל לכלב");
    await sheet.getByLabel("קטגוריה").selectOption({ label: "קטגוריה חדשה…" });
    await sheet.getByLabel("שם הקטגוריה החדשה").fill("חיות מחמד");
    await sheet.getByRole("button", { name: "הוסף", exact: true }).click();
    await expect(page.getByRole("region", { name: "חיות מחמד" }).getByText("אוכל לכלב")).toBeVisible();

    const ctx = await browser.newContext({ locale: "he-IL", viewport: { width: 390, height: 844 } });
    const other = await ctx.newPage();
    await joinAs(other, url, "רון");
    await other.getByRole("button", { name: "הוספת פריט" }).click();
    await expect(other.getByLabel("קטגוריה").locator("option", { hasText: "חיות מחמד" })).toHaveCount(1);
    await ctx.close();
  });

  test("worst-case data: a very long name does not break the layout", async ({ page }) => {
    await createGroup(page, uniq("ארוך"), "דנה");
    await addItem(page, "א".repeat(100), { quantity: "999999" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });
});

test.describe("sharing, permissions and group deletion", () => {
  test("another member joins by link, asks for a name, sees items; only the creator can delete the group", async ({ page, browser }) => {
    const group = uniq("שיתוף");
    const url = await createGroup(page, group, "דנה");
    await addItem(page, "חלב");

    const ctx = await browser.newContext({ locale: "he-IL", viewport: { width: 390, height: 844 } });
    const member = await ctx.newPage();
    await member.goto(url);
    await expect(member.getByRole("heading", { name: "איך לקרוא לך?" })).toBeVisible();
    await member.getByLabel("השם שלך").fill("רון");
    await member.getByRole("button", { name: "המשך" }).click();
    await expect(member.getByRole("heading", { name: group, level: 1 })).toBeVisible();
    await expect(member.getByText("נוסף על ידי דנה")).toBeVisible();

    // equal permissions: the member can purchase and delete the creator's item
    await member.getByRole("checkbox", { name: "סמן חלב כנרכש" }).click();
    await expect(member.getByRole("region", { name: /נרכשו/ }).getByText("חלב")).toBeVisible();

    // only the creator sees "delete group"
    await member.getByRole("button", { name: "תפריט" }).click();
    await expect(member.getByRole("menuitem", { name: "מחק קבוצה" })).toHaveCount(0);
    await expect(member.getByRole("menuitem", { name: "העתק קישור לקבוצה" })).toBeVisible();
    await member.keyboard.press("Escape");

    await page.reload();
    await page.getByRole("button", { name: "תפריט" }).click();
    await page.getByRole("menuitem", { name: "מחק קבוצה" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "מחק קבוצה" }).click();
    await expect(page).toHaveURL(/\/$/);

    // the link is dead for everyone, immediately
    await member.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(member.getByText("הקבוצה נמחקה או שהקישור אינו תקף")).toBeVisible();
    await member.goto(url);
    await expect(member.getByText("הקבוצה נמחקה או שהקישור אינו תקף")).toBeVisible();
    await ctx.close();
  });

  test("the creator renews the link: the old link dies for members, the list moves to the new one; members cannot renew", async ({ page, browser }) => {
    const group = uniq("קישור");
    const url = await createGroup(page, group, "דנה");
    await addItem(page, "חלב");

    const ctx = await browser.newContext({ locale: "he-IL", viewport: { width: 390, height: 844 } });
    const member = await ctx.newPage();
    await joinAs(member, url, "רון");
    await expect(member.getByRole("heading", { name: group, level: 1 })).toBeVisible();
    await member.getByRole("button", { name: "תפריט" }).click();
    await expect(member.getByRole("menuitem", { name: "חדש את הקישור" })).toHaveCount(0);
    await member.keyboard.press("Escape");

    await page.getByRole("button", { name: "תפריט" }).click();
    await expect(page.getByRole("menuitem", { name: "חדש את הקישור" })).toContainText("הרשימה נשארת");
    await page.getByRole("menuitem", { name: "חדש את הקישור" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("הקישור הישן יפסיק לעבוד מיד");
    await dialog.getByRole("button", { name: "ביטול" }).click();
    await expect(page).toHaveURL(url); // cancelling changes nothing

    await page.getByRole("button", { name: "תפריט" }).click();
    await page.getByRole("menuitem", { name: "חדש את הקישור" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "חדש קישור" }).click();
    await expect(page).not.toHaveURL(url);
    await expect(page).toHaveURL(/\/g\/[0-9a-f]{48}$/);
    const fresh = page.url();
    await expect(page.getByRole("heading", { name: group, level: 1 })).toBeVisible();
    await expect(page.locator(".item-name", { hasText: "חלב" })).toBeVisible();

    // the old link is dead for the member (at once, and on a fresh visit)
    await member.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(member.getByText("הקבוצה נמחקה או שהקישור אינו תקף")).toBeVisible();
    await expect(member.getByText("אפשר לבקש קישור חדש מיוצר הקבוצה")).toBeVisible();
    await member.goto(url);
    await expect(member.getByText("הקבוצה נמחקה או שהקישור אינו תקף")).toBeVisible();

    // the new link works and shows the same list
    await member.goto(fresh);
    await expect(member.getByRole("heading", { name: group, level: 1 })).toBeVisible();
    await expect(member.locator(".item-name", { hasText: "חלב" })).toBeVisible();
    await ctx.close();
  });

  test("joining by pasting the link on the home page", async ({ page, browser }) => {
    const url = await createGroup(page, uniq("הדבקה"), "דנה");
    const ctx = await browser.newContext({ locale: "he-IL", viewport: { width: 390, height: 844 } });
    const other = await ctx.newPage();
    await other.goto("/");
    await other.getByPlaceholder("הדבק קישור לקבוצה").fill(url);
    await other.getByRole("button", { name: "הצטרף" }).click();
    await expect(other.getByRole("heading", { name: "איך לקרוא לך?" })).toBeVisible();
    await ctx.close();
  });

  test("an unknown group link shows a clear message", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("השם שלך").fill("דנה");
    await page.goto(`/g/${"0".repeat(48)}`);
    await joinAs(page, `/g/${"0".repeat(48)}`, "דנה").catch(() => {});
    await expect(page.getByText("הקבוצה נמחקה או שהקישור אינו תקף")).toBeVisible();
  });
});

test.describe("link verification files for the native apps", () => {
  test("assetlinks.json and apple-app-site-association are served as JSON, unrewritten by the SPA fallback", async ({ request }) => {
    const a = await request.get("/.well-known/assetlinks.json");
    expect(a.ok()).toBe(true);
    expect(JSON.parse(await a.text())[0].target.package_name).toBe("app.shoplist.family");
    const b = await request.get("/apple-app-site-association");
    expect(b.ok()).toBe(true);
    expect(JSON.parse(await b.text()).applinks.details[0].components[0]["/"]).toBe("/g/*");
  });
});
