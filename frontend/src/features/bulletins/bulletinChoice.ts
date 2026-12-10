/*
 * One rule for "which operation bulletin does this order / plan use", shared by Capacity Planning, Line Design,
 * Planned Lines, Production Monitoring and the dashboards (UAT: each page used to pick differently — sometimes a
 * DRAFT, an ARCHIVED revision or even another style's bulletin).
 *
 * - For a style: its PUBLISHED/RELEASED bulletin first, then APPROVED, then a DRAFT/UNDER_REVIEW one; never ARCHIVED or
 *   OBSOLETE, never another style's. Within a status, the highest revision/version wins. No match → null.
 * - For a saved plan: the bulletin its stations were built from (by bulletin line id), whatever its status today, so a
 *   released plan never switches bulletin because a new revision or a draft was created later.
 */
import type { OperationBulletin } from "./api";

const STATUS_RANK: Record<string, number> = {
  PUBLISHED: 0,
  RELEASED: 0,
  APPROVED: 1,
  UNDER_REVIEW: 2,
  DRAFT: 2,
};

/** Bulletins that may be chosen for new planning (not archived / obsolete). */
export const isPlannableBulletin = (b: Pick<OperationBulletin, "status">) => b.status in STATUS_RANK;

export interface StyleRef {
  styleId?: string | number | null;
  styleNo?: string | null;
}

const sameStyle = (b: OperationBulletin, style: StyleRef) =>
  (b.styles || []).some(s =>
    (style.styleId != null && String(s.id) === String(style.styleId)) ||
    (!!style.styleNo && (s.styleNo || "").trim().toLowerCase() === style.styleNo.trim().toLowerCase()));

/** Plannable bulletins of a style, best first. */
export function bulletinsForStyle(bulletins: OperationBulletin[], style: StyleRef): OperationBulletin[] {
  if (style.styleId == null && !style.styleNo) return [];
  return bulletins
    .filter(b => isPlannableBulletin(b) && sameStyle(b, style))
    .sort((a, b) =>
      (STATUS_RANK[a.status] - STATUS_RANK[b.status]) ||
      ((b.revisionNumber ?? 0) - (a.revisionNumber ?? 0)) ||
      ((b.version ?? 0) - (a.version ?? 0)) ||
      (Number(b.id ?? 0) - Number(a.id ?? 0)));
}

/** The bulletin to use for a style, or null when the style has none (never another style's bulletin). */
export function pickBulletinForStyle(bulletins: OperationBulletin[], style: StyleRef): OperationBulletin | null {
  return bulletinsForStyle(bulletins, style)[0] ?? null;
}

/** The bulletin a saved plan was built from (the one owning most of its stations' bulletin lines), if any. */
export function bulletinOfPlan(
  bulletins: OperationBulletin[],
  plan: { assignments?: { bulletinLineId?: string | number | null }[] } | null | undefined,
): OperationBulletin | null {
  const lineIds = new Set((plan?.assignments || []).map(a => a.bulletinLineId).filter(id => id != null).map(String));
  if (lineIds.size === 0) return null;
  let best: OperationBulletin | null = null;
  let bestHits = 0;
  for (const b of bulletins) {
    const hits = (b.lines || []).filter(l => l.id != null && lineIds.has(String(l.id))).length;
    if (hits > bestHits) { best = b; bestHits = hits; }
  }
  return best;
}

/** Plan's own bulletin first; otherwise the style's best plannable bulletin. */
export function bulletinForPlanOrStyle(
  bulletins: OperationBulletin[],
  plan: { assignments?: { bulletinLineId?: string | number | null }[] } | null | undefined,
  style: StyleRef,
): OperationBulletin | null {
  return bulletinOfPlan(bulletins, plan) ?? pickBulletinForStyle(bulletins, style);
}
