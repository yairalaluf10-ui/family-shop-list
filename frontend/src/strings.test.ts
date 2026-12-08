import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { errorMessage } from "./errors";
import { he } from "./strings";

describe("Hebrew singular and plural", () => {
  it("clear-all and clear-purchased dialogs", () => {
    expect(he.clearAllBody(1)).toContain("פריט אחד יימחק");
    expect(he.clearAllBody(1)).not.toContain("1 ");
    expect(he.clearAllBody(3)).toContain("3 פריטים יימחקו");
    expect(he.clearPurchasedBody(1)).toBe("פריט אחד יימחק לצמיתות.");
    expect(he.clearPurchasedBody(2)).toBe("2 פריטים יימחקו לצמיתות.");
  });
  it("sync banners", () => {
    expect(he.offlineBanner(1)).toBe("אין חיבור. שינוי אחד ימתין לסנכרון");
    expect(he.offlineBanner(2)).toBe("אין חיבור. 2 שינויים ימתינו לסנכרון");
    expect(he.syncingBanner(1)).toBe("מסנכרן שינוי אחד…");
    expect(he.syncingBanner(5)).toBe("מסנכרן 5 שינויים…");
  });
  it("remove-from-device warns only about unsynced changes", () => {
    expect(he.forgetBody(0)).not.toContain("יאבד");
    expect(he.forgetBody(1)).toContain("שינוי אחד שעדיין לא סונכרן יאבד");
    expect(he.forgetBody(4)).toContain("4 שינויים שעדיין לא סונכרנו יאבדו");
  });
  it("limit errors have their own Hebrew messages", () => {
    expect(errorMessage(new ApiError(429, "rate_limited"))).toBe("יותר מדי בקשות, נסו שוב בעוד רגע");
    expect(errorMessage(new ApiError(429, "rate_limited_long"))).toBe("בוצעו יותר מדי ניסיונות, נסו שוב מאוחר יותר");
    expect(errorMessage(new ApiError(409, "item_limit"))).toContain("500 פריטים");
    expect(errorMessage(new ApiError(409, "category_limit"))).toContain("50 קטגוריות");
    expect(he.droppedFull).toContain("מלאה");
  });
});
