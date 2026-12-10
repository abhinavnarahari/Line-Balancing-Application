import { test, expect } from "@playwright/test";
import { needsManning, vacantPlanStations } from "../../src/features/dashboards/lineManning";
import { finishedGarmentsForOrder } from "../../src/features/line-balance/orderProgress";

test("vacant stations: a station is vacant only when none of its rows has an operator", () => {
  const plan = { assignments: [
    { bulletinLineId: 1, operationId: 11, operatorId: 5 },
    { bulletinLineId: 1, operationId: 11, operatorId: null }, // 2nd seat of a staffed station
    { bulletinLineId: 2, operationId: 12, operatorId: null }, // empty station
    { bulletinLineId: null, operationId: 13, operatorId: null }, // master-operation plan row, empty
  ] };
  expect(vacantPlanStations(plan)).toBe(2);
  expect(vacantPlanStations(null)).toBe(0);
});

test("needs manning only for a planned line with empty stations; an unplanned line is just 'No plan'", () => {
  expect(needsManning({ hasPlan: true, vacantStations: 2 })).toBe(true);
  expect(needsManning({ hasPlan: true, vacantStations: 0 })).toBe(false);
  expect(needsManning({ hasPlan: false, vacantStations: 22 })).toBe(false);
});

test("finished garments = end-of-line flow; unrecorded stations don't block; other orders and future runs ignored", () => {
  const logs = [
    { operationId: 1, goodQty: 100, orderId: 80, logDate: "2026-10-28" },
    { operationId: 2, goodQty: 90, orderId: 80, logDate: "2026-10-28" },
    // station 3 (op 3) has nothing recorded
    { operationId: 4, goodQty: 95, orderId: 80, logDate: "2026-10-29" },
    { operationId: 4, goodQty: 500, orderId: 81, logDate: "2026-10-29" }, // another order
    { operationId: 1, goodQty: 999, orderId: 80, logDate: "2027-01-15" }, // future-dated
  ];
  // flow: 100 → min(90,100)=90 → (op3 not recorded) → min(95,90)=90
  expect(finishedGarmentsForOrder(logs, [1, 2, 3, 4], 80, "2026-12-09")).toBe(90);
  expect(finishedGarmentsForOrder(logs, [1, 2, 3, 4], "80", "2026-12-09")).toBe(90);
  expect(finishedGarmentsForOrder(logs, [], 80, "2026-12-09")).toBe(0);
});
