import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarDays, CalendarRange, ChevronDown, ChevronUp, Download, Eraser, Factory, Grid3x3, PencilLine, Plus, Repeat, Send, Sparkles, Target, ExternalLink,
} from "lucide-react";
import { Modal } from "../../components/ui/Modal";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { getErrorMessage } from "../../lib/api";
import { exportToExcel } from "../../utils/excel";
import { useSubmitGuard } from "../../utils/useSubmitGuard";
import { cn } from "../../utils/cn";
import { toLocalDateString } from "../../utils/date";
import { planningApi, type PlanGrid, type PlanningMonth, type ReleaseResult, type ReleaseRow, type SuggestResult } from "./api";
import { adjacentDate, buildPlanRows, capacityFor, dateTotals, fillPreview, lineInUnit, styleCoverage, unitsOf, type PlanRow } from "./planGrid";
import {
  ActionButton, CountBadge, EmptyHint, Field, FilterSelect, IconButton, KpiCard, KpiGrid, LegendItem, LoadingRows, Meter, Notice, Section, StatusPill, TableScroll, ToolbarDivider,
} from "./ui";
import { fmt, fulfilmentStatus, inputClass, numClass, pct, shortDate, tdClass, thClass, weekday } from "./format";

interface EditingCell { lineId: number; styleId: number; date: string; value: string; changeover: boolean }
interface FillTarget { lineId: number; lineCode: string; styleId: number; styleNo: string }

/* Sticky column widths of the grid (px) */
const W_LINE = 168;
const W_STYLE = 170;
const W_TOTAL = 84;

export function PlanGridTab({ month, canPlan, onChanged }: { month: PlanningMonth; canPlan: boolean; onChanged?: () => void }) {
  const [grid, setGrid] = useState<PlanGrid | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unit, setUnit] = useState("");
  const [editing, setEditing] = useState<EditingCell | null>(null);
  const [extraRows, setExtraRows] = useState<{ lineId: number; styleId: number; styleNo: string }[]>([]);
  const [addingFor, setAddingFor] = useState<number | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [keepManual, setKeepManual] = useState(true);
  const [rampUp, setRampUp] = useState(true);
  const todayIso = toLocalDateString();
  const defaultFrom = todayIso >= month.startDate && todayIso <= month.endDate ? todayIso : month.startDate;
  const [fromDate, setFromDate] = useState(defaultFrom);
  const [suggestResult, setSuggestResult] = useState<SuggestResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showCoverage, setShowCoverage] = useState(true);
  const [manualMode, setManualMode] = useState(false);
  const [fill, setFill] = useState<FillTarget | null>(null);
  const [fillForm, setFillForm] = useState({ from: "", to: "", qty: "", changeover: false });
  const [releases, setReleases] = useState<ReleaseRow[]>([]);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseSel, setReleaseSel] = useState<Set<string>>(new Set());
  const [releaseResult, setReleaseResult] = useState<ReleaseResult | null>(null);
  const releasing = useSubmitGuard();
  const suggesting = useSubmitGuard();
  const filling = useSubmitGuard();
  const movingRef = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    setLoadError(null);
    try {
      const [g, rel] = await Promise.all([
        planningApi.getPlan(month.id),
        planningApi.getRelease(month.id).catch(() => [] as ReleaseRow[]),
      ]);
      setGrid(g);
      setReleases(rel);
      setUnit(u => u || (unitsOf(g).length === 1 ? unitsOf(g)[0] : ""));
    } catch (err) {
      setLoadError(getErrorMessage(err));
    }
  };
  useEffect(() => { load(); }, [month.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dates = grid?.month.workingDates ?? [];
  const rows = useMemo(() => (grid ? buildPlanRows(grid, unit, extraRows) : []), [grid, unit, extraRows]);
  const totals = useMemo(() => dateTotals(rows), [rows]);
  const coverage = useMemo(() => (grid ? styleCoverage(grid, unit) : []), [grid, unit]);
  const units = grid ? unitsOf(grid) : [];

  if (loadError) return <LoadErrorPanel what="the line plan" message={loadError} onRetry={load} />;
  if (!grid) return <Section title="Line plan"><LoadingRows label="Loading line plan…" /></Section>;

  const planned = rows.reduce((s, r) => s + r.total, 0);
  const target = coverage.reduce((s, c) => s + c.mrp.monthAllocation, 0);
  const planPct = target ? Math.round((planned / target) * 1000) / 10 : null;
  const lineCount = new Set(rows.map(r => r.line.id)).size;
  const linesUsed = new Set(rows.filter(r => r.total > 0).map(r => r.line.id)).size;
  const changeovers = rows.reduce((s, r) => s + Object.values(r.byDate).filter(e => e.changeover).length, 0);
  const daysLeft = dates.filter(d => d >= todayIso).length;
  const mrpForUnit = grid.mrp.filter(m => !unit || (m.unitCode ?? "").toUpperCase() === unit.toUpperCase());
  const short = coverage.filter(c => (c.coveragePercent ?? 0) < 98).length;
  const nothingPlanned = planned === 0 && rows.every(r => r.styleId === null);
  const showChoice = canPlan && nothingPlanned && mrpForUnit.length > 0 && rows.length > 0 && !manualMode;
  const stylesForLine = (r: PlanRow) => mrpForUnit.filter(m => lineInUnit(r.line, m.unitCode ?? ""));

  const changed = async () => { await load(); onChanged?.(); };

  const addStyle = (lineId: number, styleId: string) => {
    const m = mrpForUnit.find(x => String(x.styleId) === styleId);
    if (m) setExtraRows(x => [...x, { lineId, styleId: m.styleId, styleNo: m.styleNo }]);
    setAddingFor(null);
  };

  /* ── Cell editing: Enter / Tab save and move to the next day, Shift+Tab to the previous one ── */
  const cellFor = (lineId: number, styleId: number, date: string): EditingCell => {
    const e = grid.entries.find(x => x.lineId === lineId && x.styleId === styleId && x.date === date);
    return { lineId, styleId, date, value: e ? String(e.quantity) : "", changeover: e?.changeover ?? false };
  };

  const startEdit = (row: PlanRow, date: string) => {
    if (!canPlan || row.styleId === null) return;
    setEditing(cellFor(row.line.id, row.styleId, date));
  };

  const commit = async (cell: EditingCell) => {
    const qty = cell.value.trim() === "" ? 0 : Number(cell.value);
    if (!Number.isInteger(qty) || qty < 0) {
      setActionError("Enter a whole number of pieces (0 or blank removes the cell).");
      return;
    }
    const current = grid.entries.find(e => e.lineId === cell.lineId && e.styleId === cell.styleId && e.date === cell.date);
    if ((current?.quantity ?? 0) === qty && (current?.changeover ?? false) === cell.changeover) return;
    try {
      setActionError(null);
      await planningApi.saveCell(month.id, { lineId: cell.lineId, styleId: cell.styleId, date: cell.date, quantity: qty, changeover: cell.changeover });
      await changed();
    } catch (err) {
      setActionError(getErrorMessage(err));
    }
  };

  const saveAndClose = () => {
    if (!editing) return;
    const cell = editing;
    setEditing(null);
    commit(cell);
  };

  const saveAndMove = (step: 1 | -1) => {
    if (!editing) return;
    const cell = editing;
    const next = adjacentDate(dates, cell.date, step);
    movingRef.current = true;
    setEditing(next ? cellFor(cell.lineId, cell.styleId, next) : null);
    commit(cell);
  };

  /* ── Fill days (manual planning of a stretch) ── */
  const openFill = (r: PlanRow) => {
    if (r.styleId === null) return;
    const rowDates = Object.keys(r.byDate).sort();
    const last = rowDates[rowDates.length - 1];
    const afterLast = last ? adjacentDate(dates, last, 1) : null;
    const from = afterLast && afterLast >= defaultFrom ? afterLast : defaultFrom;
    const cap = capacityFor(grid, r.line.id, r.styleId);
    const mrp = grid.mrp.find(m => m.styleId === r.styleId);
    setFill({ lineId: r.line.id, lineCode: r.line.lineCode, styleId: r.styleId, styleNo: r.styleNo ?? "" });
    setFillForm({ from, to: month.endDate, qty: String(cap ?? mrp?.perDayAllocation ?? ""), changeover: !rowDates.some(d => d < from) });
    filling.reset();
  };

  const runFill = (clear: boolean) => filling.run(async () => {
    if (!fill) return;
    const qty = clear ? 0 : Number(fillForm.qty);
    if (!clear && (!Number.isInteger(qty) || qty < 1)) throw new Error("Enter the pieces per day as a whole number of at least 1.");
    if (clear && !window.confirm(`Remove ${fill.styleNo} from ${fill.lineCode} on every working day from ${shortDate(fillForm.from)} to ${shortDate(fillForm.to)}?`)) return;
    const res = await planningApi.fillRow(month.id, {
      lineId: fill.lineId, styleId: fill.styleId, fromDate: fillForm.from, toDate: fillForm.to, quantity: qty, changeoverFirstDay: fillForm.changeover,
    });
    setFill(null);
    setSuggestResult(null);
    setNotice(clear
      ? `Removed ${res.removed} days of ${fill.styleNo} on ${fill.lineCode}.`
      : `Planned ${fmt(qty)} pcs/day of ${fill.styleNo} on ${fill.lineCode} for ${res.saved} working days (${shortDate(fillForm.from)} – ${shortDate(fillForm.to)}).`);
    setExtraRows(x => x.filter(e => !(e.lineId === fill.lineId && e.styleId === fill.styleId)));
    await changed();
  });

  const runSuggest = () => suggesting.run(async () => {
    const res = await planningApi.suggestPlan(month.id, { unitCode: unit || undefined, keepManual, rampUp, fromDate });
    setSuggestResult(res);
    setNotice(null);
    setSuggestOpen(false);
    setExtraRows([]);
    await changed();
  });

  const clear = async () => {
    const scope = unit ? `unit ${unit}` : "all units";
    if (!window.confirm(`Clear the suggested cells of ${month.code} for ${scope}? Cells entered by hand stay.`)) return;
    try {
      const res = await planningApi.clearPlan(month.id, unit || undefined, true);
      setSuggestResult(null);
      setActionError(null);
      setNotice(`${res.deleted} suggested cells removed. Cells entered by hand were kept.`);
      await changed();
    } catch (err) {
      setActionError(getErrorMessage(err));
    }
  };

  /* ── Release to Planned Lines & Balancing ── */
  const releaseKey = (lineId: number, styleId: number) => `${lineId}:${styleId}`;
  const releaseFor = (lineId: number, styleId: number | null) =>
    styleId === null ? undefined : releases.find(x => x.lineId === lineId && x.styleId === styleId);
  const releaseRows = releases.filter(x => {
    const line = grid.lines.find(l => l.id === x.lineId);
    return !unit || !line || lineInUnit(line, unit);
  });
  const releasable = (x: ReleaseRow) => x.state === "NOT_RELEASED" || x.state === "CHANGED";
  const pendingRelease = releaseRows.filter(releasable).length;

  const openRelease = () => {
    releasing.reset();
    setReleaseSel(new Set(releaseRows.filter(releasable).map(x => releaseKey(x.lineId, x.styleId))));
    setReleaseOpen(true);
  };

  const toggleRelease = (key: string) => setReleaseSel(sel => {
    const next = new Set(sel);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const runRelease = () => releasing.run(async () => {
    const keys = releaseRows.filter(x => releaseSel.has(releaseKey(x.lineId, x.styleId)))
      .map(x => ({ lineId: x.lineId, styleId: x.styleId }));
    if (keys.length === 0) return;
    const res = await planningApi.release(month.id, keys);
    setReleases(res.rows);
    setReleaseResult(res);
    setReleaseOpen(false);
    onChanged?.();
  });

  const startManual = () => {
    setManualMode(true);
    setTimeout(() => gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const exportPlan = () => exportToExcel(rows.filter(r => r.styleId !== null).map(r => {
    const out: Record<string, string | number> = {
      Unit: r.line.unitCode ?? "", Line: r.line.lineCode, Supervisor: r.line.supervisorName ?? "", Style: r.styleNo ?? "", Total: r.total,
    };
    dates.forEach(d => { const e = r.byDate[d]; out[shortDate(d)] = e ? (e.changeover ? `${e.quantity} C` : e.quantity) : ""; });
    return out;
  }), `Line_Plan_${month.code}${unit ? `_${unit}` : ""}`);

  const unitFilter = units.length > 0 && (
    <FilterSelect label="Unit" value={unit} onChange={setUnit} options={[{ value: "", label: "All units" }, ...units.map(u => ({ value: u, label: u }))]} minWidth={96} />
  );
  const preview = fill ? fillPreview(grid, fill.lineId, fill.styleId, fillForm.from, fillForm.to, Number(fillForm.qty)) : null;
  const fillCap = fill ? capacityFor(grid, fill.lineId, fill.styleId) : null;

  return (
    <div className="space-y-5">
      <KpiGrid>
        <KpiCard label="Planned vs MRP" value={pct(planPct)} icon={<Target />} tone={fulfilmentStatus(planPct)} progress={planPct ?? 0}
          caption={`${fmt(planned)} of ${fmt(target)} pcs allocated`} />
        <KpiCard label="Lines in use" value={`${linesUsed}`} unit={`of ${lineCount}`} icon={<Factory />} caption={unit ? `Unit ${unit} and lines with no unit` : "All units"} />
        <KpiCard label="Changeovers" value={fmt(changeovers)} icon={<Repeat />} caption="First day of a new style on a line" />
        <KpiCard label="Working days" value={fmt(dates.length)} icon={<CalendarDays />} caption={`${daysLeft} left · ${month.plannedDays} planned days`} />
      </KpiGrid>

      {mrpForUnit.length === 0 && (
        <Notice tone="warn" title={`No MRP${unit ? ` for ${unit}` : ""} in ${month.code}`}>Import the MRP sheet in step 2 before planning the lines.</Notice>
      )}
      {actionError && <Notice tone="error" onDismiss={() => setActionError(null)}>{actionError}</Notice>}
      {notice && <Notice tone="ok" onDismiss={() => setNotice(null)}>{notice}</Notice>}
      {releaseResult && (
        <Notice tone={releaseResult.skipped > 0 ? "warn" : "ok"} onDismiss={() => setReleaseResult(null)}
          title={`${releaseResult.created + releaseResult.updated} line${releaseResult.created + releaseResult.updated === 1 ? "" : "s"} sent to Planned Balancing`
            + (releaseResult.updated ? ` (${releaseResult.updated} updated)` : "")
            + (releaseResult.skipped ? ` · ${releaseResult.skipped} skipped` : "")}
          action={<Link to="/line-balance" className="text-[12px] font-bold text-[#9C5B3C] hover:underline whitespace-nowrap">Open Planned Balancing</Link>}>
          Each line now has a draft plan with its own order. Open it from the line's <b>In balancing</b> link, assign operators, balance and release it to the floor.
          {releaseResult.messages.length > 0 && (
            <ul className="mt-1.5 list-disc pl-5 space-y-0.5">{releaseResult.messages.map(m => <li key={m}>{m}</li>)}</ul>
          )}
        </Notice>
      )}
      {suggestResult && (
        <Notice
          tone={suggestResult.shortfalls.length ? "warn" : "ok"}
          title={`Suggested ${fmt(suggestResult.entriesCreated)} line-days on ${suggestResult.linesUsed} lines from ${shortDate(suggestResult.fromDate)}`}
          onDismiss={() => setSuggestResult(null)}
        >
          {suggestResult.keptManualEntries > 0 && <div>{suggestResult.keptManualEntries} cells entered by hand were kept.</div>}
          {suggestResult.keptPastEntries > 0 && <div>{suggestResult.keptPastEntries} cells before {shortDate(suggestResult.fromDate)} were left as they were and count towards the month.</div>}
          {suggestResult.shortfalls.length > 0 && (
            <>
              <div className="mt-1.5 font-semibold">Couldn't fit the full month quantity for:</div>
              <ul className="list-disc ml-4 mt-0.5 space-y-0.5">
                {suggestResult.shortfalls.map(s => (
                  <li key={`${s.unitCode}-${s.styleNo}`}>
                    <b>{s.styleNo}</b>{s.unitCode ? ` (${s.unitCode})` : ""}: planned {fmt(s.planned)} of {fmt(s.required)}. {s.reason}.
                  </li>
                ))}
              </ul>
            </>
          )}
        </Notice>
      )}

      {showChoice && (
        <section className="bg-white rounded-2xl border border-[#E6DDCE] shadow-[0_1px_2px_rgba(34,25,18,0.04)] p-5">
          <h2 className="text-[15px] font-bold tracking-tight text-[#221912]">How do you want to plan {unit ? `the ${unit} lines` : "the lines"}?</h2>
          <p className="text-[12.5px] text-[#8C7E6E] mt-0.5">Either way you can change any cell afterwards, and mix both: cells you enter by hand are kept when you suggest again.</p>
          <div className="grid md:grid-cols-2 gap-3 mt-4">
            <button type="button" onClick={() => setSuggestOpen(true)}
              className="group text-left rounded-xl border border-[#EBD9C8] bg-[#FBF5EF] hover:border-[#9C5B3C] p-4 flex gap-4 transition-colors cursor-pointer">
              <span className="shrink-0 w-10 h-10 rounded-lg bg-[#9C5B3C] text-white flex items-center justify-center"><Sparkles className="w-5 h-5" /></span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-[14px] font-bold text-[#221912]">Suggest plan <StatusPill tone="brand">Recommended</StatusPill></span>
                <span className="block text-[12.5px] text-[#5C4D3E] mt-1 leading-snug">
                  The system fills every line day by day from the MRP and each line's capacity: biggest styles first, a style stays on its line, changeovers marked.
                </span>
              </span>
            </button>
            <button type="button" onClick={startManual}
              className="group text-left rounded-xl border border-[#E6DDCE] bg-white hover:border-[#9C5B3C] hover:bg-[#FDFBF8] p-4 flex gap-4 transition-colors cursor-pointer">
              <span className="shrink-0 w-10 h-10 rounded-lg bg-[#F6F1E8] border border-[#E6DDCE] text-[#9C5B3C] flex items-center justify-center"><PencilLine className="w-5 h-5" /></span>
              <span className="min-w-0">
                <span className="block text-[14px] font-bold text-[#221912]">Plan manually</span>
                <span className="block text-[12.5px] text-[#5C4D3E] mt-1 leading-snug">
                  Choose a style for each line, then use <b>Fill days</b> to plan a stretch at once, or type quantities cell by cell.
                </span>
              </span>
            </button>
          </div>
        </section>
      )}

      {coverage.length > 0 && !nothingPlanned && (
        <Section
          title="Plan vs MRP by style"
          subtitle="Pieces planned on the lines against each style's month allocation"
          badge={short > 0 ? <StatusPill tone="warn">{short} short</StatusPill> : <StatusPill tone="good">All covered</StatusPill>}
          flush
          actions={
            <ActionButton variant="ghost" icon={showCoverage ? <ChevronUp /> : <ChevronDown />} onClick={() => setShowCoverage(s => !s)}>
              {showCoverage ? "Hide" : `Show ${coverage.length} styles`}
            </ActionButton>
          }
        >
          {showCoverage && (
            <TableScroll maxHeight="280px">
              <table className="w-full border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th className={thClass}>Unit</th>
                    <th className={thClass}>Style</th>
                    <th className={thClass}>Vertical</th>
                    <th className={cn(thClass, numClass)}>Per day</th>
                    <th className={cn(thClass, numClass)}>Allocation</th>
                    <th className={cn(thClass, numClass)}>Planned</th>
                    <th className={cn(thClass, numClass)}>Gap</th>
                    <th className={cn(thClass, "w-[220px]")}>Coverage</th>
                  </tr>
                </thead>
                <tbody>
                  {coverage.map(c => {
                    const tone = fulfilmentStatus(c.coveragePercent);
                    const gap = c.planned - c.mrp.monthAllocation;
                    return (
                      <tr key={c.mrp.id} className="hover:bg-[#FAF7F2]">
                        <td className={cn(tdClass, "text-[#8C7E6E]")}>{c.mrp.unitCode || "—"}</td>
                        <td className={cn(tdClass, "font-semibold")}>{c.mrp.styleNo}</td>
                        <td className={tdClass}>{c.mrp.vertical || "—"}</td>
                        <td className={cn(tdClass, numClass)}>{fmt(c.mrp.perDayAllocation)}</td>
                        <td className={cn(tdClass, numClass)}>{fmt(c.mrp.monthAllocation)}</td>
                        <td className={cn(tdClass, numClass, "font-semibold")}>{fmt(c.planned)}</td>
                        <td className={cn(tdClass, numClass, gap < 0 ? "text-rose-700" : "text-[#8C7E6E]")}>{gap > 0 ? "+" : ""}{fmt(gap)}</td>
                        <td className={tdClass}>
                          <div className="flex items-center gap-3">
                            <Meter value={c.coveragePercent ?? 0} tone={tone === "neutral" ? "brand" : tone} className="flex-1" />
                            <span className="w-14 text-right font-semibold">{pct(c.coveragePercent)}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          )}
        </Section>
      )}

      <div ref={gridRef} className="scroll-mt-4">
        <Section
          title="Line × date plan"
          subtitle={canPlan
            ? "Suggest a plan, or plan by hand: choose a style for a line, then Fill days or type in the cells. Enter or Tab saves and moves to the next day."
            : "Pieces planned per line and style for each working day"}
          badge={<CountBadge>{lineCount} lines</CountBadge>}
          flush
          actions={
            <>
              {unitFilter}
              <ToolbarDivider />
              <ActionButton icon={<Download />} onClick={exportPlan} disabled={planned === 0}>Export</ActionButton>
              {canPlan && (
                <>
                  <ActionButton icon={<Eraser />} onClick={clear} disabled={planned === 0}>Clear suggestion</ActionButton>
                  <ActionButton variant="primary" icon={<Sparkles />} onClick={() => setSuggestOpen(true)} disabled={mrpForUnit.length === 0}>Suggest plan</ActionButton>
                  <ActionButton icon={<Send />} onClick={openRelease} disabled={planned === 0}
                    title="Create a draft plan in Planned Lines & Balancing for each line and style">
                    Release to Planned Balancing{pendingRelease > 0 && releaseRows.length > 0 ? ` (${pendingRelease})` : ""}
                  </ActionButton>
                </>
              )}
            </>
          }
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-2.5 border-b border-[#F0EAE0] bg-[#FDFBF8]">
            <LegendItem swatch="bg-amber-100 ring-1 ring-amber-300">Changeover day</LegendItem>
            <LegendItem swatch="bg-white ring-1 ring-[#E6DDCE] shadow-[inset_3px_0_0_#9C5B3C]">Entered by hand (kept on re-suggest)</LegendItem>
            <LegendItem swatch="bg-[#FBF5EF] ring-1 ring-[#EBD9C8]">Today</LegendItem>
            <LegendItem swatch="bg-[#F8F5F0] ring-1 ring-[#E6DDCE]">Saturday</LegendItem>
          </div>

          {canPlan && manualMode && nothingPlanned && (
            <div className="px-5 py-3 border-b border-[#F0EAE0]">
              <Notice title="Planning by hand">
                1. Choose a style in a line's <b>Style</b> column. 2. Click <b>Fill days</b> (<CalendarRange className="inline w-3.5 h-3.5 -mt-0.5" />) to plan a stretch of days at once,
                or click any day and type the pieces. You can still use <b>Suggest plan</b> for the remaining lines later.
              </Notice>
            </div>
          )}

          {rows.length === 0 ? (
            <EmptyHint icon={<Grid3x3 />} title={unit ? `No lines in unit ${unit}` : "No active sewing lines"}>
              Set the Unit and Product Category on each line (Lines screen) so the planner can place styles on them.
            </EmptyHint>
          ) : (
            <TableScroll maxHeight="68vh">
              <table className="border-collapse text-left">
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className={cn(thClass, "sticky left-0 z-30")} style={{ minWidth: W_LINE, width: W_LINE }}>Line</th>
                    <th className={cn(thClass, "sticky z-30")} style={{ left: W_LINE, minWidth: W_STYLE, width: W_STYLE }}>Style</th>
                    <th className={cn(thClass, numClass, "sticky z-30 border-r border-r-[#E6DDCE]")} style={{ left: W_LINE + W_STYLE, minWidth: W_TOTAL, width: W_TOTAL }}>Total</th>
                    {dates.map(d => {
                      const today = d === todayIso;
                      const sat = new Date(`${d}T00:00:00`).getDay() === 6;
                      return (
                        <th key={d} className={cn(thClass, "text-center min-w-[68px] h-12 leading-tight", sat && "bg-[#F3EEE6]", today && "bg-[#F6E9DC] text-[#7A452D]")}>
                          <div className="font-bold">{shortDate(d)}</div>
                          <div className="text-[11px] font-medium">{today ? "Today" : weekday(d)}</div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const firstOfLine = i === 0 || rows[i - 1].line.id !== r.line.id;
                    const lineStyles = stylesForLine(r);
                    const sep = firstOfLine && i > 0 ? "border-t border-t-[#E6DDCE]" : "";
                    return (
                      <tr key={`${r.line.id}-${r.styleId ?? "none"}`} className="group">
                        <td className={cn(tdClass, sep, "sticky left-0 z-10 bg-white align-top group-hover:bg-[#FDFBF8]", !firstOfLine && "border-b-transparent")} style={{ minWidth: W_LINE, width: W_LINE }}>
                          {firstOfLine && (
                            <div className="min-w-0">
                              <div className="font-bold text-[#221912]">{r.line.lineCode}</div>
                              <div className="text-[11.5px] text-[#8C7E6E] truncate" title={[r.line.unitCode, r.line.productCategory, r.line.supervisorName].filter(Boolean).join(" · ")}>
                                {[r.line.unitCode, r.line.productCategory, r.line.supervisorName].filter(Boolean).join(" · ") || r.line.lineName}
                              </div>
                              {canPlan && r.styleId !== null && (
                                addingFor === r.line.id ? (
                                  <select autoFocus className={cn(inputClass, "h-8 mt-1.5 w-full text-[12px]")} aria-label={`Another style for ${r.line.lineCode}`} defaultValue=""
                                    onBlur={() => setAddingFor(null)} onChange={e => addStyle(r.line.id, e.target.value)}>
                                    <option value="" disabled>Choose style…</option>
                                    {lineStyles.map(m => <option key={m.id} value={m.styleId}>{m.styleNo}{m.unitCode ? ` (${m.unitCode})` : ""}</option>)}
                                  </select>
                                ) : (
                                  <button type="button" className="mt-1 inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#9C5B3C] hover:text-[#7A452D] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                    disabled={lineStyles.length === 0} onClick={() => setAddingFor(r.line.id)}>
                                    <Plus className="w-3.5 h-3.5" /> Another style
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </td>
                        <td className={cn(tdClass, sep, "sticky z-10 bg-white group-hover:bg-[#FDFBF8] py-1.5")} style={{ left: W_LINE, minWidth: W_STYLE, width: W_STYLE }}>
                          {r.styleId !== null ? (
                            <div className="flex items-center justify-between gap-1">
                              <div className="min-w-0">
                                <span className="block font-semibold truncate">{r.styleNo}</span>
                                <ReleaseTag row={releaseFor(r.line.id, r.styleId)} />
                              </div>
                              {canPlan && <IconButton label={`Fill days: ${r.styleNo} on ${r.line.lineCode}`} onClick={() => openFill(r)}><CalendarRange /></IconButton>}
                            </div>
                          ) : canPlan && lineStyles.length > 0 ? (
                            <select className={cn(inputClass, "h-8 w-full text-[12px] text-[#8C7E6E]")} aria-label={`Style for ${r.line.lineCode}`} value=""
                              onChange={e => addStyle(r.line.id, e.target.value)}>
                              <option value="" disabled>Choose style…</option>
                              {lineStyles.map(m => <option key={m.id} value={m.styleId}>{m.styleNo}{m.unitCode ? ` (${m.unitCode})` : ""}</option>)}
                            </select>
                          ) : (
                            <span className="text-[#B5A897]">Nothing planned</span>
                          )}
                        </td>
                        <td className={cn(tdClass, sep, numClass, "sticky z-10 bg-white font-bold border-r border-r-[#E6DDCE] group-hover:bg-[#FDFBF8]")} style={{ left: W_LINE + W_STYLE, minWidth: W_TOTAL, width: W_TOTAL }}>
                          {r.total ? fmt(r.total) : ""}
                        </td>
                        {dates.map(d => {
                          const e = r.byDate[d];
                          const today = d === todayIso;
                          const sat = new Date(`${d}T00:00:00`).getDay() === 6;
                          const isEditing = editing && editing.lineId === r.line.id && editing.styleId === r.styleId && editing.date === d;
                          const editable = canPlan && r.styleId !== null;
                          return (
                            <td key={d}
                              className={cn(tdClass, sep, "p-0 text-right min-w-[68px]",
                                sat && "bg-[#FBF9F5]", today && "bg-[#FDF6EF]",
                                e?.changeover && "bg-amber-50",
                                e?.manual && "shadow-[inset_3px_0_0_#9C5B3C]",
                                editable && !isEditing && "cursor-pointer hover:bg-[#F6EFE6]")}
                              title={e ? `${e.styleNo}: ${e.quantity}${e.changeover ? " · changeover" : ""}${e.manual ? " · entered by hand" : ""}` : editable ? "Click to enter pieces" : undefined}
                              onClick={() => !isEditing && startEdit(r, d)}>
                              {isEditing ? (
                                <div className="flex items-center gap-1 p-1">
                                  <input autoFocus type="number" min={0} aria-label={`Plan for ${r.line.lineCode} ${r.styleNo} on ${d}`}
                                    className="w-[60px] h-8 px-1.5 text-right text-[13px] tabular-nums rounded-md border border-[#9C5B3C] ring-2 ring-[#9C5B3C]/15 focus:outline-none"
                                    value={editing.value}
                                    onFocus={ev => ev.target.select()}
                                    onChange={ev => setEditing({ ...editing, value: ev.target.value })}
                                    onKeyDown={ev => {
                                      if (ev.key === "Enter" || (ev.key === "Tab" && !ev.shiftKey)) { ev.preventDefault(); saveAndMove(1); }
                                      else if (ev.key === "Tab" && ev.shiftKey) { ev.preventDefault(); saveAndMove(-1); }
                                      else if (ev.key === "Escape") setEditing(null);
                                    }}
                                    onBlur={ev => {
                                      if (movingRef.current) { movingRef.current = false; return; }
                                      // keep editing when moving to the changeover toggle of the same cell
                                      if ((ev.relatedTarget as HTMLElement | null)?.dataset?.cellToggle) return;
                                      saveAndClose();
                                    }} />
                                  <button type="button" data-cell-toggle="1" title="Mark as changeover day" aria-pressed={editing.changeover}
                                    className={cn("h-8 w-7 text-[11px] font-bold rounded-md border cursor-pointer",
                                      editing.changeover ? "bg-amber-200 border-amber-400 text-amber-900" : "bg-white border-[#E6DDCE] text-[#8C7E6E]")}
                                    onClick={() => setEditing({ ...editing, changeover: !editing.changeover })}
                                    onBlur={ev => { if (!(ev.relatedTarget instanceof HTMLInputElement)) saveAndClose(); }}>
                                    C
                                  </button>
                                </div>
                              ) : (
                                <span className={cn("block px-2.5 py-2", e?.changeover && "text-amber-900 font-semibold")}>{e ? fmt(e.quantity) : ""}</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 z-20">
                  <tr>
                    <td className={cn(tdClass, "sticky left-0 z-30 bg-[#FAF7F2] font-bold border-t border-t-[#E6DDCE]")} colSpan={2}>Total per day</td>
                    <td className={cn(tdClass, numClass, "sticky z-30 bg-[#FAF7F2] font-bold border-t border-t-[#E6DDCE] border-r border-r-[#E6DDCE]")} style={{ left: W_LINE + W_STYLE }}>{fmt(planned)}</td>
                    {dates.map(d => (
                      <td key={d} className={cn(tdClass, numClass, "bg-[#FAF7F2] font-bold border-t border-t-[#E6DDCE]", d === todayIso && "bg-[#F6E9DC]")}>{totals[d] ? fmt(totals[d]) : ""}</td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </TableScroll>
          )}
        </Section>
      </div>

      {/* Fill days */}
      <Modal isOpen={!!fill} onClose={() => setFill(null)} title="Fill days" subtitle={fill ? `${fill.styleNo} on ${fill.lineCode}` : undefined} maxWidth="max-w-lg">
        {fill && preview && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label="From" required>
                <input type="date" className={cn(inputClass, "w-full")} value={fillForm.from} min={month.startDate} max={month.endDate}
                  onChange={e => setFillForm(f => ({ ...f, from: e.target.value || f.from }))} />
              </Field>
              <Field label="To" required>
                <input type="date" className={cn(inputClass, "w-full")} value={fillForm.to} min={fillForm.from || month.startDate} max={month.endDate}
                  onChange={e => setFillForm(f => ({ ...f, to: e.target.value || f.to }))} />
              </Field>
              <Field label="Pieces per day" required
                hint={fillCap ? <>Line capacity for this style: <b>{fmt(fillCap)}</b>/day (tailors × shift minutes × efficiency ÷ SMV).</> : "Line capacity unknown: the line has no tailor count or the style no SMV."}>
                <input type="number" min={1} className={cn(inputClass, "w-full text-right")} value={fillForm.qty}
                  onChange={e => setFillForm(f => ({ ...f, qty: e.target.value }))} />
              </Field>
              <div className="flex flex-col gap-1.5">
                <span className="text-[12.5px] font-semibold text-[#5C4D3E]">First day</span>
                <label className="flex items-center gap-2.5 h-9 px-3 rounded-lg border border-[#E6DDCE] bg-white cursor-pointer hover:bg-[#FAF7F2]">
                  <input type="checkbox" className="accent-[#9C5B3C] w-4 h-4" checked={fillForm.changeover} onChange={e => setFillForm(f => ({ ...f, changeover: e.target.checked }))} />
                  <span className="text-[13px] text-[#221912]">Changeover day</span>
                </label>
              </div>
            </div>

            <div className="rounded-xl border border-[#EBD9C8] bg-[#FBF5EF] px-4 py-3 text-[12.5px] text-[#5C4D3E] leading-relaxed">
              <div className="text-[14px] font-bold text-[#221912] tabular-nums">
                {preview.days} working days × {fmt(Number(fillForm.qty) || 0)} = {fmt(preview.rangeQty)} pcs
              </div>
              {preview.allocation !== null ? (
                <>
                  {fill.styleNo} after this: <b>{fmt(preview.plannedAfter)}</b> of {fmt(preview.allocation)} allocated
                  {" "}(<span className={cn("font-semibold", preview.plannedAfter >= preview.allocation * 0.98 ? "text-emerald-700" : "text-amber-700")}>
                    {pct(Math.round((preview.plannedAfter / Math.max(1, preview.allocation)) * 1000) / 10)}
                  </span>)
                  {preview.plannedAfter < preview.allocation && <>, still {fmt(preview.allocation - preview.plannedAfter)} pcs to place</>}.
                </>
              ) : <>This style is not in the {month.code} MRP.</>}
              <div className="text-[#8C7E6E] mt-0.5">Sundays and holidays are skipped. Days already planned for this style on this line are replaced; other styles stay.</div>
            </div>

            {filling.error && <Notice tone="error">{filling.error}</Notice>}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F0EAE0]">
              <ActionButton variant="danger" icon={<Eraser />} onClick={() => runFill(true)} disabled={filling.saving || preview.days === 0}>Remove these days</ActionButton>
              <div className="flex gap-2">
                <ActionButton variant="ghost" onClick={() => setFill(null)}>Cancel</ActionButton>
                <ActionButton variant="primary" icon={<CalendarRange />} onClick={() => runFill(false)} loading={filling.saving} disabled={preview.days === 0}>
                  Fill {preview.days} days
                </ActionButton>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={releaseOpen} onClose={() => setReleaseOpen(false)} title="Release to Planned Balancing"
        subtitle={`${month.code} · ${unit ? `unit ${unit}` : "all units"}`} maxWidth="max-w-5xl">
        <div className="space-y-4">
          <p className="text-[13px] text-[#5C4F42] leading-relaxed">
            Each line and style gets its own production order (quantity = the line's month plan, delivery = its last planned day) and a
            <b> draft plan</b> in Planned Lines &amp; Balancing with the daily target below. Then open it there, assign operators, balance and
            release it to the floor. Releasing again updates the quantity, dates and target; operators and the plan's status stay as you set them.
          </p>
          <TableScroll>
            <table className="w-full text-[13px]">
              <thead>
                <tr>
                  <th className={cn(thClass, "w-8")}>
                    <input type="checkbox" aria-label="Select all lines that can be released"
                      checked={releaseRows.some(releasable) && releaseRows.filter(releasable).every(x => releaseSel.has(releaseKey(x.lineId, x.styleId)))}
                      onChange={e => setReleaseSel(e.target.checked ? new Set(releaseRows.filter(releasable).map(x => releaseKey(x.lineId, x.styleId))) : new Set())} />
                  </th>
                  <th className={thClass}>Line</th>
                  <th className={thClass}>Style</th>
                  <th className={thClass}>Planned days</th>
                  <th className={cn(thClass, numClass)}>Month qty</th>
                  <th className={cn(thClass, numClass)}>Target / day</th>
                  <th className={thClass}>Order</th>
                  <th className={thClass}>Bulletin</th>
                  <th className={thClass}>Status</th>
                </tr>
              </thead>
              <tbody>
                {releaseRows.length === 0 && (
                  <tr><td colSpan={9} className={cn(tdClass, "text-center text-[#8C7E6E] py-6")}>Nothing planned{unit ? ` on ${unit} lines` : ""} yet.</td></tr>
                )}
                {releaseRows.map(x => {
                  const key = releaseKey(x.lineId, x.styleId);
                  const can = releasable(x);
                  return (
                    <tr key={key} className={cn("border-t border-[#F0EAE0]", !can && "text-[#8C7E6E]")}>
                      <td className={tdClass}>
                        <input type="checkbox" disabled={!can} checked={can && releaseSel.has(key)} onChange={() => toggleRelease(key)}
                          aria-label={`Release ${x.styleNo} on ${x.lineCode}`} />
                      </td>
                      <td className={cn(tdClass, "font-semibold text-[#221912]")}>{x.lineCode}</td>
                      <td className={cn(tdClass, "font-semibold text-[#221912]")}>{x.styleNo}</td>
                      <td className={tdClass}>
                        {x.firstDate && x.lastDate ? `${shortDate(x.firstDate)} – ${shortDate(x.lastDate)}` : "—"}
                        {x.plannedDays > 0 && <span className="text-[#8C7E6E]"> · {x.plannedDays} d</span>}
                      </td>
                      <td className={cn(tdClass, numClass)}>{x.plannedQty ? fmt(x.plannedQty) : "—"}</td>
                      <td className={cn(tdClass, numClass, "font-semibold")}>
                        {x.dailyTarget ? fmt(x.dailyTarget) : "—"}
                        {x.state === "CHANGED" && x.releasedDailyTarget != null && x.releasedDailyTarget !== x.dailyTarget && (
                          <span className="block text-[11px] font-normal text-[#8C7E6E]">was {fmt(x.releasedDailyTarget)}</span>
                        )}
                      </td>
                      <td className={tdClass}>{x.orderNo ?? <span className="text-[#8C7E6E]">New order</span>}</td>
                      <td className={tdClass}>
                        {x.bulletinCode
                          ? <span>{x.bulletinCode}<span className="block text-[11px] text-[#8C7E6E]">{(x.bulletinStatus ?? "").toLowerCase()}</span></span>
                          : <Link to="/operation-bulletins" className="text-[#B4442F] font-semibold hover:underline">Create bulletin</Link>}
                      </td>
                      <td className={tdClass}><StatusPill tone={RELEASE_TONE[x.state]} title={x.message ?? undefined}>{RELEASE_LABEL[x.state]}</StatusPill></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
          {releaseRows.some(x => x.state === "NO_BULLETIN") && (
            <Notice tone="warn">Lines without an operation bulletin can't be balanced. Create and approve the style's bulletin, then release them.</Notice>
          )}
          {releasing.error && <Notice tone="error">{releasing.error}</Notice>}
          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-[12px] text-[#8C7E6E]">{releaseSel.size} of {releaseRows.length} selected</span>
            <div className="flex gap-2">
              <ActionButton variant="ghost" onClick={() => setReleaseOpen(false)}>Cancel</ActionButton>
              <ActionButton variant="primary" icon={<Send />} onClick={runRelease} loading={releasing.saving} disabled={releaseSel.size === 0}>
                Release {releaseSel.size} line{releaseSel.size === 1 ? "" : "s"}
              </ActionButton>
            </div>
          </div>
        </div>
      </Modal>

      <Modal isOpen={suggestOpen} onClose={() => setSuggestOpen(false)} title="Suggest line plan" subtitle={`${month.code} · ${unit ? `unit ${unit}` : "all units"}`} maxWidth="max-w-lg">
        <div className="space-y-4">
          <div className="rounded-xl border border-[#F0EAE0] bg-[#FDFBF8] px-4 py-3">
            <div className="text-[12.5px] font-semibold text-[#5C4D3E] mb-1.5">How the plan is built</div>
            <ul className="list-disc ml-4 space-y-1 text-[12.5px] text-[#5C4D3E] leading-snug">
              <li>Biggest styles first. A style stays on its line and moves to a second line only when one line can't make the month quantity.</li>
              <li>Lines keep to their product category; lines with no category can take any style.</li>
              <li>Daily output = tailors × shift minutes × MRP efficiency ÷ SMV.</li>
              <li>The first day of a new style on a line is marked as a changeover.</li>
              {Number(month.overPlanPercent) > 0 && <li>Adds the month's {month.overPlanPercent}% over-plan.</li>}
            </ul>
          </div>

          <Field label="Plan from" hint="Days before this date keep their plan and count towards the month.">
            <input type="date" className={cn(inputClass, "w-48")} value={fromDate} min={month.startDate} max={month.endDate} onChange={e => setFromDate(e.target.value || defaultFrom)} />
          </Field>

          <div className="space-y-2">
            <label className="flex items-start gap-2.5 text-[13px] text-[#221912] cursor-pointer">
              <input type="checkbox" className="accent-[#9C5B3C] w-4 h-4 mt-0.5" checked={keepManual} onChange={e => setKeepManual(e.target.checked)} />
              <span>Keep the cells I entered by hand</span>
            </label>
            <label className="flex items-start gap-2.5 text-[13px] text-[#221912] cursor-pointer">
              <input type="checkbox" className="accent-[#9C5B3C] w-4 h-4 mt-0.5" checked={rampUp} onChange={e => setRampUp(e.target.checked)} />
              <span>Ramp up after a changeover <span className="text-[#8C7E6E]">(50% on day 1, 80% on day 2)</span></span>
            </label>
          </div>

          <Notice tone="warn">This replaces the current suggestion{unit ? ` on ${unit} lines` : ""} from {shortDate(fromDate)} on{keepManual ? "" : ", including the cells you entered by hand"}.</Notice>
          {suggesting.error && <Notice tone="error">{suggesting.error}</Notice>}
          <div className="flex justify-end gap-2 pt-2 border-t border-[#F0EAE0]">
            <ActionButton variant="ghost" onClick={() => setSuggestOpen(false)}>Cancel</ActionButton>
            <ActionButton variant="primary" icon={<Sparkles />} onClick={runSuggest} loading={suggesting.saving}>Suggest plan</ActionButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}

const RELEASE_LABEL: Record<ReleaseRow["state"], string> = {
  NOT_RELEASED: "New", UP_TO_DATE: "Up to date", CHANGED: "Plan changed", NO_BULLETIN: "No bulletin", REMOVED: "Not in plan",
};
const RELEASE_TONE: Record<ReleaseRow["state"], "neutral" | "good" | "warn" | "critical" | "info" | "brand"> = {
  NOT_RELEASED: "info", UP_TO_DATE: "good", CHANGED: "warn", NO_BULLETIN: "critical", REMOVED: "neutral",
};

/** Where a line × style stands in Planned Lines & Balancing, with a link to its plan once released. */
function ReleaseTag({ row }: { row?: ReleaseRow }) {
  if (!row || row.state === "NOT_RELEASED") return null;
  if (row.state === "NO_BULLETIN" && !row.orderId) {
    return <span className="block text-[11px] text-[#B4442F]" title={row.message ?? undefined}>No bulletin</span>;
  }
  if (!row.orderId) return null;
  const href = `/line-balance?orderId=${row.orderId}&lineId=${row.lineId}${row.shiftId ? `&shiftId=${row.shiftId}` : ""}`;
  const onFloor = row.linePlanStatus === "active";
  const changed = row.state === "CHANGED";
  return (
    <Link to={href} title={`${row.orderNo ?? ""}${changed ? " · the plan changed since it was released" : ""}`}
      className={cn("inline-flex items-center gap-1 text-[11px] font-semibold hover:underline",
        changed ? "text-amber-700" : onFloor ? "text-emerald-700" : "text-[#9C5B3C]")}>
      {changed ? "Changed · release again" : onFloor ? "On floor" : "In balancing"}
      <ExternalLink className="w-3 h-3" />
    </Link>
  );
}
