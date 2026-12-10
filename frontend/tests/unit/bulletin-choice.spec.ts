import { test, expect } from "@playwright/test";
import { bulletinForPlanOrStyle, bulletinOfPlan, bulletinsForStyle, pickBulletinForStyle } from "../../src/features/bulletins/bulletinChoice";
import type { OperationBulletin, BulletinStatus } from "../../src/features/bulletins/api";

const ob = (id: number, status: BulletinStatus, styleId: number, rev = 1, lineIds: number[] = []): OperationBulletin => ({
  id, bulletinCode: `OB-${id}`, name: `OB ${id}`, version: 1, revisionNumber: rev, status,
  styles: [{ id: styleId, styleNo: `STY-${styleId}` }],
  lines: lineIds.map((lid, i) => ({ id: lid, sequence: i + 1, operationId: 900 + i, smv: 0.5 })) as OperationBulletin["lines"],
});

test("a style's published bulletin beats a newer draft; archived and other styles are never chosen", () => {
  const all = [ob(1, "DRAFT", 10, 3), ob(2, "PUBLISHED", 10, 1), ob(3, "ARCHIVED", 10, 5), ob(4, "PUBLISHED", 20)];
  expect(pickBulletinForStyle(all, { styleId: 10 })?.id).toBe(2);
  expect(bulletinsForStyle(all, { styleId: 10 }).map(b => b.id)).toEqual([2, 1]);
});

test("highest revision wins within the same status; style can be matched by its number", () => {
  const all = [ob(1, "APPROVED", 10, 1), ob(2, "APPROVED", 10, 2)];
  expect(pickBulletinForStyle(all, { styleNo: "sty-10" })?.id).toBe(2);
});

test("a style without a bulletin gets none — never somebody else's", () => {
  expect(pickBulletinForStyle([ob(4, "PUBLISHED", 20)], { styleId: 10 })).toBeNull();
  expect(pickBulletinForStyle([ob(4, "PUBLISHED", 20)], {})).toBeNull();
});

test("a saved plan keeps the bulletin it was built on, even after a newer one or an archive", () => {
  const built = ob(1, "ARCHIVED", 10, 1, [101, 102, 103]);
  const newer = ob(2, "PUBLISHED", 10, 2, [201, 202]);
  const plan = { assignments: [{ bulletinLineId: 101 }, { bulletinLineId: 102 }, { bulletinLineId: null }] };
  expect(bulletinOfPlan([built, newer], plan)?.id).toBe(1);
  expect(bulletinForPlanOrStyle([built, newer], plan, { styleId: 10 })?.id).toBe(1);
  // no plan (or a plan without bulletin lines) → the style rule
  expect(bulletinForPlanOrStyle([built, newer], null, { styleId: 10 })?.id).toBe(2);
});
