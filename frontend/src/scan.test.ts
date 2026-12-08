import { describe, expect, it } from "vitest";
import { errorMessage } from "./errors";
import { ApiError } from "./api";
import { fitSize, initialRows, planAdds, rowStatus, type ReviewRow } from "./scan";
import type { Item } from "./types";

const item = (o: Partial<Item> & { name: string }): Item => ({ id: o.name, quantity: null, category: "other", purchased: false, ...o });
const row = (key: number, name: string, quantity = "", checked = true, unclear = false): ReviewRow => ({ key, name, quantity, checked, unclear });

describe("rowStatus", () => {
  const items = [item({ name: "חלב", quantity: 2 }), item({ name: "לחם", purchased: true })];
  it("uses the same duplicate rules as adding by hand", () => {
    expect(rowStatus(items, row(0, "ביצים"))).toBe("new");
    expect(rowStatus(items, row(0, " חלב ", "2"))).toBe("exists");
    expect(rowStatus(items, row(0, "חלב", "5"))).toBe("update_quantity");
    expect(rowStatus(items, row(0, "לחם"))).toBe("purchased");
  });
  it("flags empty names and bad quantities", () => {
    expect(rowStatus(items, row(0, "   "))).toBe("empty");
    expect(rowStatus(items, row(0, "מים", "abc"))).toBe("invalid_quantity");
    expect(rowStatus(items, row(0, "מים", "-1"))).toBe("invalid_quantity");
  });
});

describe("initialRows", () => {
  it("ticks only the rows that would add or update something", () => {
    const items = [item({ name: "חלב", quantity: 2 }), item({ name: "לחם", purchased: true })];
    const rows = initialRows(
      [
        { name: "ביצים", quantity: null },
        { name: "חלב", quantity: 2 },
        { name: "חלב", quantity: 6 },
        { name: "לחם", quantity: null },
      ],
      items,
    );
    expect(rows.map((r) => r.checked)).toEqual([true, false, true, false]);
    expect(rows[2]).toMatchObject({ name: "חלב", quantity: "6" });
  });
});

describe("initialRows with doubtful lines", () => {
  it("leaves a line the reader was unsure of unticked, even though it would be new", () => {
    const rows = initialRows(
      [
        { name: "ביצים", quantity: null },
        { name: "יוגורט", quantity: null, unclear: true },
      ],
      [],
    );
    expect(rows.map((r) => [r.checked, r.unclear])).toEqual([
      [true, false],
      [false, true],
    ]);
  });
  it("a doubtful line that is never ticked is not added", () => {
    const rows = initialRows([{ name: "יוגורט", quantity: null, unclear: true }], []);
    expect(planAdds(rows, []).add).toEqual([]);
  });
});

describe("planAdds", () => {
  it("queues new items and quantity updates, and skips items already on the list or bought", () => {
    const items = [item({ name: "חלב", quantity: 2 }), item({ name: "לחם", purchased: true })];
    const plan = planAdds([row(0, "ביצים", "12"), row(1, "חלב", "5"), row(2, "חלב", "2"), row(3, "לחם")], items);
    expect(plan.add).toEqual([
      { name: "ביצים", quantity: 12 },
      { name: "חלב", quantity: 5 },
    ]);
    expect(plan).toMatchObject({ created: 1, updated: 1, skipped: 2 });
  });
  it("ignores unticked rows and skips empty names and invalid quantities", () => {
    const plan = planAdds([row(0, "ביצים", "", false), row(1, "  "), row(2, "מים", "x"), row(3, "גבינה")], []);
    expect(plan.add).toEqual([{ name: "גבינה", quantity: null }]);
    expect(plan.skipped).toBe(2);
  });
  it("treats the same product twice on one photo as one (larger quantity, never a sum)", () => {
    const plan = planAdds([row(0, "מים", "2"), row(1, " מים ", "6"), row(2, "מים", "3")], []);
    expect(plan.created).toBe(1);
    expect(plan.updated).toBe(1);
    expect(plan.skipped).toBe(1);
    expect(plan.add.map((a) => a.quantity)).toEqual([2, 6]); // the server keeps the larger one
  });
  it("stops creating at the group cap but still updates quantities", () => {
    const items = [item({ name: "א", quantity: 1 }), item({ name: "ב" })];
    const plan = planAdds([row(0, "ג"), row(1, "ד"), row(2, "א", "9")], items, 3);
    expect(plan.add.map((a) => a.name)).toEqual(["ג", "א"]);
    expect(plan).toMatchObject({ created: 1, updated: 1, skipped: 1 });
  });
});

describe("fitSize", () => {
  it("scales the longer side down to the limit and never up", () => {
    expect(fitSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitSize(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitSize(1, 5000, 1600)).toEqual({ width: 1, height: 1600 });
  });
});

describe("scan error messages", () => {
  it("every scan error code has its own Hebrew message", () => {
    for (const code of ["scan_unavailable", "scan_failed", "scan_budget", "image_too_large", "invalid_image", "image_required"]) {
      const msg = errorMessage(new ApiError(code === "scan_unavailable" ? 503 : 400, code));
      expect(msg, code).not.toBe(errorMessage(new ApiError(400, "nope")));
    }
  });
});
