/* Pure helpers for the line × date production plan grid. */
import type { MrpLine, PlanEntry, PlanGrid, PlanLine } from "./api";

export interface PlanRow {
  line: PlanLine;
  styleId: number | null;
  styleNo: string | null;
  byDate: Record<string, PlanEntry>;
  total: number;
}

/** Whether a line belongs to the unit filter ("" = all; lines with no unit show under every unit) */
export function lineInUnit(line: PlanLine, unit: string): boolean {
  if (!unit) return true;
  const u = (line.unitCode ?? "").trim();
  return u === "" || u.toUpperCase() === unit.toUpperCase();
}

/** One row per line + style planned on it; a line with nothing planned gets one empty row */
export function buildPlanRows(grid: PlanGrid, unit: string, extraRows: { lineId: number; styleId: number; styleNo: string }[] = []): PlanRow[] {
  const rows: PlanRow[] = [];
  for (const line of grid.lines.filter(l => lineInUnit(l, unit))) {
    const byStyle = new Map<number, PlanRow>();
    for (const e of grid.entries) {
      if (e.lineId !== line.id) continue;
      let row = byStyle.get(e.styleId);
      if (!row) {
        row = { line, styleId: e.styleId, styleNo: e.styleNo, byDate: {}, total: 0 };
        byStyle.set(e.styleId, row);
      }
      row.byDate[e.date] = e;
      row.total += e.quantity;
    }
    for (const x of extraRows) {
      if (x.lineId === line.id && !byStyle.has(x.styleId)) {
        byStyle.set(x.styleId, { line, styleId: x.styleId, styleNo: x.styleNo, byDate: {}, total: 0 });
      }
    }
    const lineRows = [...byStyle.values()].sort((a, b) => firstDate(a).localeCompare(firstDate(b)) || (a.styleNo ?? "").localeCompare(b.styleNo ?? ""));
    rows.push(...(lineRows.length ? lineRows : [{ line, styleId: null, styleNo: null, byDate: {}, total: 0 }]));
  }
  return rows;
}

function firstDate(r: PlanRow): string {
  const dates = Object.keys(r.byDate).sort();
  return dates[0] ?? "9999";
}

/** Planned pieces per date over the given rows */
export function dateTotals(rows: PlanRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const r of rows) for (const [d, e] of Object.entries(r.byDate)) totals[d] = (totals[d] ?? 0) + e.quantity;
  return totals;
}

export interface StyleCoverage {
  mrp: MrpLine;
  /** Month allocation incl. the over-plan % */
  target: number;
  planned: number;
  /** planned ÷ allocation (without over-plan), % */
  coveragePercent: number | null;
}

/** How much of each MRP style the plan covers (plans on lines of other units are not counted) */
export function styleCoverage(grid: PlanGrid, unit: string): StyleCoverage[] {
  const lineUnit = new Map(grid.lines.map(l => [l.id, (l.unitCode ?? "").trim().toUpperCase()]));
  const over = 1 + (Number(grid.month.overPlanPercent) || 0) / 100;
  return grid.mrp
    .filter(m => !unit || (m.unitCode ?? "").toUpperCase() === unit.toUpperCase())
    .map(m => {
      const mUnit = (m.unitCode ?? "").toUpperCase();
      const planned = grid.entries
        .filter(e => e.styleId === m.styleId)
        .filter(e => { const lu = lineUnit.get(e.lineId) ?? ""; return lu === "" || mUnit === "" || lu === mUnit; })
        .reduce((s, e) => s + e.quantity, 0);
      return {
        mrp: m,
        target: Math.round(m.monthAllocation * over),
        planned,
        coveragePercent: m.monthAllocation > 0 ? Math.round((planned / m.monthAllocation) * 1000) / 10 : null,
      };
    });
}

/** Units present in the MRP or on lines, for the unit filter */
export function unitsOf(grid: Pick<PlanGrid, "lines" | "mrp">): string[] {
  const s = new Set<string>();
  grid.mrp.forEach(m => m.unitCode && s.add(m.unitCode.toUpperCase()));
  grid.lines.forEach(l => l.unitCode && s.add(l.unitCode.trim().toUpperCase()));
  return [...s].sort();
}

/** Working date next to `date` in the month (step +1 / −1), or null at either end */
export function adjacentDate(dates: string[], date: string, step: 1 | -1): string | null {
  const i = dates.indexOf(date);
  if (i < 0) return null;
  return dates[i + step] ?? null;
}

export interface FillPreview {
  /** Working days in the range */
  days: number;
  /** Pieces this row plans in the range after the fill */
  rangeQty: number;
  /** The style's month allocation (null when the style is not in the MRP) */
  allocation: number | null;
  /** The style's planned pieces across all lines after the fill */
  plannedAfter: number;
}

/** What filling one line + style with `qty` per working day from..to does to the style's plan */
export function fillPreview(grid: PlanGrid, lineId: number, styleId: number, from: string, to: string, qty: number): FillPreview {
  const dates = grid.month.workingDates.filter(d => d >= from && d <= to);
  const inRange = new Set(dates);
  const plannedNow = grid.entries.filter(e => e.styleId === styleId).reduce((s, e) => s + e.quantity, 0);
  const replaced = grid.entries.filter(e => e.styleId === styleId && e.lineId === lineId && inRange.has(e.date)).reduce((s, e) => s + e.quantity, 0);
  const rangeQty = dates.length * Math.max(0, qty || 0);
  const mrp = grid.mrp.filter(m => m.styleId === styleId);
  return {
    days: dates.length,
    rangeQty,
    allocation: mrp.length ? mrp.reduce((s, m) => s + m.monthAllocation, 0) : null,
    plannedAfter: plannedNow - replaced + rangeQty,
  };
}

/** Pieces per day the line can make of the style, when known */
export function capacityFor(grid: PlanGrid, lineId: number, styleId: number): number | null {
  return grid.capacities?.find(c => c.lineId === lineId && c.styleId === styleId)?.perDay ?? null;
}
