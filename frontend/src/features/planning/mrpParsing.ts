/*
 * Reads the PPC MRP sheet (as in Template.xlsx / the client's "M10 MRP" sheet): a title row, then a header row with
 * Unit, Style, Vertical, Prod Group, Changed Capacity, SMV, AM, Eff, MP, Critical, Day Plan/4 Week, Day Plan/5 Week
 * (Indicator optional). Columns are matched by name, so their order and extra columns don't matter.
 */
import * as XLSX from "xlsx";
import { MAX_EXCEL_BYTES } from "../../utils/excel";
import type { MrpRow } from "./api";

type Field = keyof Omit<MrpRow, "rowNumber">;

const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();

/** Which MRP field a header names, if any */
export function mrpFieldFor(header: unknown): Field | null {
  const h = norm(header);
  if (!h) return null;
  if (h.includes("day plan") || h.startsWith("dayplan")) {
    if (/\b5\b/.test(h)) return "dayPlan5Week";
    if (/\b4\b/.test(h)) return "dayPlan4Week";
    return null;
  }
  const exact: Record<string, Field> = {
    "unit": "unitCode", "unit code": "unitCode",
    "style": "styleNo", "style no": "styleNo", "style #": "styleNo", "style number": "styleNo",
    "vertical": "vertical", "vert grp": "vertical", "vertical group": "vertical",
    "prod group": "prodGroup", "product group": "prodGroup", "prod grp": "prodGroup",
    "changed capacity": "changedCapacity", "capacity": "changedCapacity",
    "smv": "smv", "sam": "smv",
    "am": "availableMinutes", "available minutes": "availableMinutes", "avail min": "availableMinutes",
    "eff": "efficiencyPercent", "eff %": "efficiencyPercent", "efficiency": "efficiencyPercent", "efficiency %": "efficiencyPercent",
    "mp": "manpower", "manpower": "manpower", "man power": "manpower",
    "critical": "criticalQty", "critical qty": "criticalQty",
    "indicator": "indicator", "remarks": "indicator",
  };
  return exact[h] ?? null;
}

/** A number from a cell: accepts 1,958 / "65%" / blanks (null). NaN when it isn't a number. */
export function cellNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return isFinite(v) ? v : NaN;
  const s = String(v).replace(/,/g, "").replace(/%$/, "").trim();
  if (s === "" || s === "-") return null;
  const n = Number(s);
  return isFinite(n) ? n : NaN;
}

/** Efficiency as a percentage: Excel stores 65% as 0.65 */
export function efficiencyPercent(v: unknown): number | null {
  const n = cellNumber(v);
  if (n === null || isNaN(n)) return n;
  const isPercentText = typeof v === "string" && v.trim().endsWith("%");
  return !isPercentText && n > 0 && n <= 1.5 ? Math.round(n * 10000) / 100 : n;
}

export interface ParsedMrp {
  rows: MrpRow[];
  units: string[];
  errors: string[];
  /** 1-based Excel row number of the header row */
  headerRow: number;
}

const INTEGER_FIELDS: Field[] = ["changedCapacity", "availableMinutes", "manpower", "criticalQty", "dayPlan4Week", "dayPlan5Week"];

/** Parses the sheet's rows (array of arrays, as from sheet_to_json with header: 1) */
export function parseMrpRows(aoa: unknown[][]): ParsedMrp {
  const headerIndex = aoa.slice(0, 15).findIndex(r => {
    const fields = (r ?? []).map(mrpFieldFor);
    return fields.includes("styleNo") && (fields.includes("dayPlan5Week") || fields.includes("dayPlan4Week"));
  });
  if (headerIndex < 0) {
    return { rows: [], units: [], headerRow: 0,
      errors: ["Couldn't find the MRP header row. It needs at least a 'Style' column and a 'Day Plan/4 Week' or 'Day Plan/5 Week' column."] };
  }
  const columns = new Map<number, Field>();
  (aoa[headerIndex] ?? []).forEach((h, i) => {
    const f = mrpFieldFor(h);
    if (f && ![...columns.values()].includes(f)) columns.set(i, f);
  });

  const rows: MrpRow[] = [];
  const errors: string[] = [];
  const units = new Set<string>();
  for (let r = headerIndex + 1; r < aoa.length; r++) {
    const cells = aoa[r] ?? [];
    const excelRow = r + 1;
    const row: MrpRow = { rowNumber: excelRow, styleNo: "" };
    columns.forEach((field, i) => {
      const v = cells[i];
      if (field === "unitCode" || field === "styleNo" || field === "vertical" || field === "prodGroup" || field === "indicator") {
        const s = v === null || v === undefined ? "" : String(v).trim();
        (row as unknown as Record<string, unknown>)[field] = field === "unitCode" ? s.toUpperCase() : s;
      } else if (field === "efficiencyPercent") {
        row.efficiencyPercent = efficiencyPercent(v);
      } else {
        (row as unknown as Record<string, unknown>)[field] = cellNumber(v);
      }
    });
    const style = row.styleNo;
    if (!style) continue;                                    // blank / spacer rows
    if (/^(grand\s*)?total$/i.test(style) || /^total$/i.test(row.unitCode ?? "")) continue;

    const bad: string[] = [];
    columns.forEach(field => {
      const v = (row as unknown as Record<string, unknown>)[field];
      if (typeof v === "number" && isNaN(v)) bad.push(field);
    });
    if (bad.length) {
      errors.push(`Row ${excelRow}: style ${style} has text where a number is expected (${bad.join(", ")}).`);
      continue;
    }
    INTEGER_FIELDS.forEach(f => {
      const v = row[f];
      if (typeof v === "number") (row as unknown as Record<string, unknown>)[f] = Math.round(v);
    });
    if (!((row.dayPlan5Week ?? 0) > 0 || (row.dayPlan4Week ?? 0) > 0)) {
      errors.push(`Row ${excelRow}: style ${style} has no day plan.`);
      continue;
    }
    units.add(row.unitCode ?? "");
    rows.push(row);
  }
  return { rows, units: [...units].sort(), errors, headerRow: headerIndex + 1 };
}

/** Reads the MRP sheet of a workbook: the sheet whose name contains "MRP", else the first sheet */
export async function readMrpFile(file: File): Promise<ParsedMrp & { sheetName: string }> {
  if (file.size > MAX_EXCEL_BYTES) {
    throw new Error(`File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). The limit is 10 MB.`);
  }
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheetName = wb.SheetNames.find(n => /mrp/i.test(n)) ?? wb.SheetNames[0];
  if (!sheetName) throw new Error("The file has no sheets.");
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, blankrows: false, defval: null });
  return { ...parseMrpRows(aoa), sheetName };
}
