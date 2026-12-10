/*
 * Deploying a substitute for an absent operator: on every RELEASED line plan, the stations where the absent operator
 * is assigned get the substitute instead. Plans are saved with release=false, which keeps their status as it is.
 * Pure (no API calls) so it can be unit-tested; ReplacementModal does the saving.
 */
import type { LinePlan } from "../line-balance/api";

export interface SubstitutionPlanUpdate {
  planId: string | number;
  lineLabel: string;
  stations: number;
  request: Omit<LinePlan, "id" | "status"> & { release: false };
}

export type SubstitutionResult =
  | { ok: true; updates: SubstitutionPlanUpdate[]; stations: number }
  | { ok: false; reason: string };

const same = (a: unknown, b: unknown) => a != null && b != null && String(a) === String(b);

export function planSubstitution(
  plans: LinePlan[],
  absent: { id: string | number; name: string },
  substitute: { id: string | number; name: string },
): SubstitutionResult {
  const released = plans.filter(p => p.status === "active");

  const busy = released.find(p => p.assignments.some(a => same(a.operatorId, substitute.id)));
  if (busy) {
    return { ok: false, reason: `${substitute.name} is already assigned on ${busy.lineCode || "another line"}'s released plan. Pick a free operator.` };
  }

  const updates: SubstitutionPlanUpdate[] = [];
  for (const plan of released) {
    let stations = 0;
    const assignments = plan.assignments.map(a => {
      if (!same(a.operatorId, absent.id)) return a;
      stations++;
      return { ...a, operatorId: substitute.id };
    });
    if (stations === 0) continue;
    updates.push({
      planId: plan.id,
      lineLabel: plan.lineCode || plan.lineName || `plan #${plan.id}`,
      stations,
      request: {
        orderId: plan.orderId,
        shiftId: plan.shiftId,
        lineId: plan.lineId ?? null,
        targetOutput: plan.targetOutput,
        allowance: plan.allowance,
        allowancePfd: plan.allowancePfd,
        plannedEfficiency: plan.plannedEfficiency,
        assignments,
        release: false,
      },
    });
  }

  if (updates.length === 0) {
    return { ok: false, reason: `${absent.name} isn't assigned to a station on any released line plan, so there is nothing to replace.` };
  }
  return { ok: true, updates, stations: updates.reduce((n, u) => n + u.stations, 0) };
}
