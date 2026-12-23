/* Formatting helpers and shared class names of the monthly planning screens. */

/* Visual rules follow the dashboards (features/dashboards/DashboardUI.tsx): sentence-case labels, 13px body,
   12px secondary text, tabular numbers, status colours only for state. */
export const inputClass =
  "h-9 px-3 rounded-lg border border-[#E6DDCE] bg-white text-[13px] text-[#221912] placeholder:text-[#B5A897] transition-colors " +
  "hover:border-[#D6C7B3] focus:outline-none focus:border-[#9C5B3C] focus:ring-2 focus:ring-[#9C5B3C]/15 disabled:bg-[#FAF7F2] disabled:text-[#8C7E6E]";
export const labelClass = "text-[12px] font-semibold text-[#5C4D3E]";
export const thClass = "px-3 h-10 text-left text-[12px] font-semibold text-[#8C7E6E] whitespace-nowrap bg-[#FAF7F2] border-b border-[#E6DDCE]";
export const tdClass = "px-3 py-2.5 text-[13px] text-[#221912] whitespace-nowrap border-b border-[#F0EAE0] tabular-nums";
export const numClass = "text-right tabular-nums";

export const fmt = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined || isNaN(n) ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`);

/** dd-MMM (e.g. 12-Dec) */
export const shortDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return `${String(d.getDate()).padStart(2, "0")}-${d.toLocaleString("en-GB", { month: "short" })}`;
};
export const weekday = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleString("en-GB", { weekday: "short" });
export const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/** Text colour for a fulfilment / against-plan %: green ≥ 98, amber ≥ 85, else red */
export const fulfilmentTone = (p: number | null | undefined) =>
  p === null || p === undefined ? "text-[#8C7E6E]" : p >= 98 ? "text-emerald-700" : p >= 85 ? "text-amber-700" : "text-rose-700";

/** Status tone for a fulfilment %, for KPI cards and pills */
export const fulfilmentStatus = (p: number | null | undefined): "neutral" | "good" | "warn" | "critical" =>
  p === null || p === undefined ? "neutral" : p >= 98 ? "good" : p >= 85 ? "warn" : "critical";

/** 12 Dec – 14 Jan */
export const rangeLabel = (start: string, end: string) => {
  const f = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${f(start)} – ${f(end)}`;
};

/** Working days of a range (mirrors the backend PlanningCalendar), for the live preview */
export function countWorkingDays(start: string, end: string, sundayOff: boolean, holidays: string[]): number {
  if (!start || !end || end < start) return 0;
  const off = new Set(holidays);
  let n = 0;
  for (let d = new Date(`${start}T00:00:00`); d <= new Date(`${end}T00:00:00`); d.setDate(d.getDate() + 1)) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (sundayOff && d.getDay() === 0) continue;
    if (off.has(iso)) continue;
    n++;
  }
  return n;
}
