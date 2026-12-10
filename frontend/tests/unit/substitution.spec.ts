import { test, expect } from "@playwright/test";
import { planSubstitution } from "../../src/features/immediate-actions/substitution";
import type { LinePlan } from "../../src/features/line-balance/api";

const plan = (id: number, status: LinePlan["status"], ops: (number | null)[], lineCode = `LINE-0${id}`): LinePlan => ({
  id, orderId: 100 + id, shiftId: 1, lineId: id, lineCode, targetOutput: 1000, plannedEfficiency: 80, status,
  assignments: ops.map((operatorId, i) => ({ bulletinLineId: 500 + i, operationId: 900 + i, operatorId })),
});

const absent = { id: 20, name: "Sowmya" };
const sub = { id: 77, name: "Anantha" };

test("swaps the absent operator on every station of released plans only, keeping status", () => {
  const r = planSubstitution([plan(1, "active", [20, 21, 20]), plan(2, "draft", [20])], absent, sub);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.stations).toBe(2);
  expect(r.updates).toHaveLength(1);
  expect(r.updates[0].request.assignments.map(a => a.operatorId)).toEqual([77, 21, 77]);
  expect(r.updates[0].request.release).toBe(false);
  // everything else in the plan is sent back unchanged
  expect(r.updates[0].request.assignments[0].bulletinLineId).toBe(500);
  expect(r.updates[0].request.targetOutput).toBe(1000);
});

test("refuses when the absent operator is on no released plan", () => {
  const r = planSubstitution([plan(1, "active", [21]), plan(2, "draft", [20])], absent, sub);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reason).toContain("Sowmya");
});

test("refuses a substitute who is already on a released plan", () => {
  const r = planSubstitution([plan(1, "active", [20]), plan(5, "active", [77], "LINE-05")], absent, sub);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.reason).toContain("LINE-05");
});

test("ids compare as strings (API may return numbers or strings)", () => {
  const r = planSubstitution([plan(1, "active", [20])], { id: "20", name: "Sowmya" }, { id: "77", name: "Anantha" });
  expect(r.ok && r.stations).toBe(1);
});
