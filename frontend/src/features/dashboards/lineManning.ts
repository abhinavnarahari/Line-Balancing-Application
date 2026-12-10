/*
 * One definition of "needs manning", shared by the Overall and Line Operations dashboards (UAT: they disagreed —
 * Overall compared people against the line master's operator count, Line Operations also counted unplanned lines).
 *
 * A line NEEDS MANNING when its released plan has at least one station with no operator.
 * A line without a released plan is "No plan" — never "needs manning" as well.
 */
import type { LinePlan } from "../line-balance/api";

/** Stations of a plan that have no operator. A station = one bulletin line (or one operation for plans built
 *  from master operations); it is vacant when none of its assignment rows has an operator. */
export function vacantPlanStations(plan: Pick<LinePlan, "assignments"> | null | undefined): number {
  const staffed = new Map<string, boolean>();
  (plan?.assignments || []).forEach((a, i) => {
    const key = a.bulletinLineId != null ? `bl:${a.bulletinLineId}` : a.operationId != null ? `op:${a.operationId}` : `row:${i}`;
    staffed.set(key, (staffed.get(key) ?? false) || a.operatorId != null);
  });
  let vacant = 0;
  staffed.forEach(v => { if (!v) vacant++; });
  return vacant;
}

export function needsManning(line: { hasPlan: boolean; vacantStations: number }): boolean {
  return line.hasPlan && line.vacantStations > 0;
}
