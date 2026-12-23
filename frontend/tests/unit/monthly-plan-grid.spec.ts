import { test, expect } from "@playwright/test";
import { adjacentDate, buildPlanRows, capacityFor, dateTotals, fillPreview, lineInUnit, styleCoverage, unitsOf } from "../../src/features/planning/planGrid";
import { countWorkingDays } from "../../src/features/planning/format";
import type { PlanGrid, PlanningMonth } from "../../src/features/planning/api";

const month = { id: 1, code: "M10", startDate: "2026-12-12", endDate: "2027-01-14", plannedDays: 24, workingDays: 28, calendarDays: 34,
  sundayOff: true, overPlanPercent: 2, status: "ACTIVE", holidays: [], workingDates: ["2026-12-12", "2026-12-14"], mrpLineCount: 2 } as PlanningMonth;

const grid: PlanGrid = {
  month,
  lines: [
    { id: 1, lineCode: "L01", lineName: "Line 1", unitCode: "U12B" },
    { id: 2, lineCode: "L02", lineName: "Line 2", unitCode: "U12A" },
    { id: 3, lineCode: "L03", lineName: "Line 3", unitCode: null },
  ],
  entries: [
    { id: 1, lineId: 1, styleId: 10, styleNo: "1535", date: "2026-12-12", quantity: 351, changeover: true, manual: false },
    { id: 2, lineId: 1, styleId: 10, styleNo: "1535", date: "2026-12-14", quantity: 561, changeover: false, manual: false },
    { id: 3, lineId: 1, styleId: 11, styleNo: "1302", date: "2026-12-14", quantity: 100, changeover: true, manual: true },
    { id: 4, lineId: 2, styleId: 10, styleNo: "1535", date: "2026-12-12", quantity: 700, changeover: false, manual: false },
  ],
  mrp: [
    { id: 1, styleId: 10, styleNo: "1535", unitCode: "U12B", perDayAllocation: 695, monthAllocation: 16680 },
    { id: 2, styleId: 11, styleNo: "1302", unitCode: "U12B", perDayAllocation: 800, monthAllocation: 19200 },
  ],
};

test("rows per line and style, in plan order; lines with nothing planned get an empty row", () => {
  const rows = buildPlanRows(grid, "U12B");
  expect(rows.map(r => `${r.line.lineCode}:${r.styleNo ?? "-"}:${r.total}`)).toEqual(["L01:1535:912", "L01:1302:100", "L03:-:0"]);
  expect(rows[0].byDate["2026-12-12"].changeover).toBe(true);
  expect(buildPlanRows(grid, "").length).toBe(4);
});

test("a style added by hand shows as an empty row on its line", () => {
  const rows = buildPlanRows(grid, "U12B", [{ lineId: 3, styleId: 11, styleNo: "1302" }]);
  expect(rows.find(r => r.line.id === 3)?.styleNo).toBe("1302");
});

test("daily totals and plan coverage only count lines of the MRP row's unit", () => {
  const rows = buildPlanRows(grid, "U12B");
  expect(dateTotals(rows)).toEqual({ "2026-12-12": 351, "2026-12-14": 661 });
  const cov = styleCoverage(grid, "U12B");
  const s1535 = cov.find(c => c.mrp.styleNo === "1535")!;
  expect(s1535.planned).toBe(912);         // the U12A line's 700 is not counted
  expect(s1535.target).toBe(Math.round(16680 * 1.02));
  expect(s1535.coveragePercent).toBe(5.5);
});

test("unit helpers", () => {
  expect(unitsOf(grid)).toEqual(["U12A", "U12B"]);
  expect(lineInUnit(grid.lines[2], "U12B")).toBe(true);   // no unit set: shows everywhere
  expect(lineInUnit(grid.lines[1], "U12B")).toBe(false);
});

test("working days skip Sundays and holidays (M10: 12-Dec to 14-Jan with Sankranti = 28)", () => {
  expect(countWorkingDays("2026-12-12", "2027-01-14", true, ["2027-01-14"])).toBe(28);
  expect(countWorkingDays("2026-12-12", "2027-01-14", false, [])).toBe(34);
  expect(countWorkingDays("2027-01-14", "2026-12-12", true, [])).toBe(0);
});

test("Enter / Tab move to the next working day and stop at the month's ends", () => {
  expect(adjacentDate(month.workingDates, "2026-12-12", 1)).toBe("2026-12-14");
  expect(adjacentDate(month.workingDates, "2026-12-14", 1)).toBeNull();
  expect(adjacentDate(month.workingDates, "2026-12-12", -1)).toBeNull();
  expect(adjacentDate(month.workingDates, "2026-12-13", 1)).toBeNull(); // a Sunday is not a grid column
});

test("fill preview counts working days and replaces this row's cells in the range", () => {
  // Line 1 / 1535 already has 351 + 561; line 2 has 700 of 1535 → 1,612 planned
  const p = fillPreview(grid, 1, 10, "2026-12-12", "2026-12-14", 600);
  expect(p.days).toBe(2);
  expect(p.rangeQty).toBe(1200);
  expect(p.allocation).toBe(16680);
  expect(p.plannedAfter).toBe(700 + 1200);
  // A style outside the MRP has no allocation
  expect(fillPreview(grid, 1, 99, "2026-12-12", "2026-12-12", 10).allocation).toBeNull();
});

test("line capacity for a style comes from the grid when the server knows it", () => {
  const withCap: PlanGrid = { ...grid, capacities: [{ lineId: 1, styleId: 10, perDay: 702 }] };
  expect(capacityFor(withCap, 1, 10)).toBe(702);
  expect(capacityFor(withCap, 1, 11)).toBeNull();
  expect(capacityFor(grid, 1, 10)).toBeNull();
});
