import { test, expect } from "@playwright/test";
import { defaultPlannedOrder, operatorConflicts, takenByOtherReleasedPlans } from "../../src/features/line-balance/planSelection";

const name = (id: string | number) => `Op${id}`;

test("one operator on two stations of the plan is a conflict", () => {
  const stations = [
    { operationName: "Attach strap", operatorIds: [1, 2] },
    { operationName: "Hem", operatorIds: [2] },
    { operationName: "Label", operatorIds: [null] },
  ];
  expect(operatorConflicts(stations, [], 80, name)).toEqual(["Op2 is on two stations (Attach strap and Hem)."]);
});

test("an operator on another order's released plan is a conflict; drafts and this order's own plan are not", () => {
  const plans = [
    { orderId: 81, lineCode: "LINE-05", status: "active", assignments: [{ operatorId: 7 }] },
    { orderId: 82, lineCode: "LINE-08", status: "draft", assignments: [{ operatorId: 8 }] },
    { orderId: 80, lineCode: "LINE-01", status: "active", assignments: [{ operatorId: 9 }] },
  ];
  const stations = [{ operationName: "A", operatorIds: [7, 8, 9] }];
  expect(operatorConflicts(stations, plans, 80, name)).toEqual(["Op7 is already on LINE-05's released plan."]);
  expect([...takenByOtherReleasedPlans(plans, 80).keys()]).toEqual(["7"]);
});

test("planning pages open on the most urgent released plan, not the newest order", () => {
  const orders = [
    { id: 94, status: "PLANNED", deliveryDate: "2027-03-01" }, // newest, no plan
    { id: 81, status: "PLANNED", deliveryDate: "2026-11-13" },
    { id: 80, status: "PLANNED", deliveryDate: "2026-11-10" },
    { id: 70, status: "COMPLETED", deliveryDate: "2026-01-01" },
  ];
  expect(defaultPlannedOrder(orders, [{ orderId: 81, status: "active" }, { orderId: 80, status: "active" }])?.id).toBe(80);
  expect(defaultPlannedOrder(orders, [{ orderId: 81, status: "draft" }])?.id).toBe(81);
  expect(defaultPlannedOrder(orders, [])?.id).toBe(94);
});
