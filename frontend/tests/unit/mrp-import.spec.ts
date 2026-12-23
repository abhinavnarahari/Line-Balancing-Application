import { test, expect } from "@playwright/test";
import { parseMrpRows, efficiencyPercent, cellNumber, mrpFieldFor } from "../../src/features/planning/mrpParsing";

// Same layout as the client's MRP sheet (Template.xlsx): a title row, then the header row
const header = ["Unit", "Style", "Vertical", "Prod Group", "Changed Capacity", "SMV", "AM", "Eff", "MP", "Critical", "Day Plan/4 Week", "Day Plan/5 Week"];
const sheet: unknown[][] = [
  ["M10 MRP"],
  header,
  ["U12B", 9928, "Sports Men's", "VE2", 2700, 5, 480, 0.65, 41, 4835, 2650, 2659],
  ["u12b", "1535", "Women's Innerwear", "CS1", "537", 4, 480, "73%", 9, 419, 728, 695],
  ["U12A", "1302", "Sports Women's", "BO2", null, 13.18, 480, 0.73, 30, null, 800, null],
  [null, null],
  ["Total", null, null, null, 37805, 5.41, null, 0.5643, 739, 613347, null, null],
];

test("reads the MRP sheet by header names, below a title row", () => {
  const parsed = parseMrpRows(sheet);
  expect(parsed.headerRow).toBe(2);
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map(r => r.styleNo)).toEqual(["9928", "1535", "1302"]);
  expect(parsed.units).toEqual(["U12A", "U12B"]);
  const first = parsed.rows[0];
  expect(first).toMatchObject({ rowNumber: 3, unitCode: "U12B", vertical: "Sports Men's", prodGroup: "VE2", changedCapacity: 2700,
    smv: 5, availableMinutes: 480, efficiencyPercent: 65, manpower: 41, criticalQty: 4835, dayPlan4Week: 2650, dayPlan5Week: 2659 });
  expect(parsed.rows[1]).toMatchObject({ unitCode: "U12B", changedCapacity: 537, efficiencyPercent: 73, dayPlan5Week: 695 });
  expect(parsed.rows[2]).toMatchObject({ dayPlan4Week: 800, dayPlan5Week: null, criticalQty: null });
});

test("columns can be in any order and the total row is skipped", () => {
  const reordered = [["Day Plan/5 Week", "Style", "Unit"], [700, "A1", "U1"], [null, "Grand Total", null]];
  const parsed = parseMrpRows(reordered);
  expect(parsed.rows).toHaveLength(1);
  expect(parsed.rows[0]).toMatchObject({ styleNo: "A1", unitCode: "U1", dayPlan5Week: 700 });
});

test("rows with text in number columns or no day plan are reported, not imported", () => {
  const parsed = parseMrpRows([header, ["U1", "S1", "", "", "", "abc", 480, 0.7, 5, 10, 100, 100], ["U1", "S2", "", "", "", 4, 480, 0.7, 5, 10, 0, null]]);
  expect(parsed.rows).toHaveLength(0);
  expect(parsed.errors[0]).toContain("Row 2");
  expect(parsed.errors[0]).toContain("smv");
  expect(parsed.errors[1]).toContain("no day plan");
});

test("a sheet without the header row explains what's missing", () => {
  expect(parseMrpRows([["Style", "Qty"], ["A", 1]]).errors[0]).toContain("Day Plan");
});

test("cell helpers", () => {
  expect(cellNumber("1,958")).toBe(1958);
  expect(cellNumber("")).toBeNull();
  expect(cellNumber("x")).toBeNaN();
  expect(efficiencyPercent(0.565)).toBe(56.5);
  expect(efficiencyPercent("87%")).toBe(87);
  expect(efficiencyPercent(87)).toBe(87);
  expect(mrpFieldFor("Day Plan/5 Week")).toBe("dayPlan5Week");
  expect(mrpFieldFor("Day Plan for 4 Weeks")).toBe("dayPlan4Week");
  expect(mrpFieldFor("Vert. Grp")).toBe("vertical");
});
