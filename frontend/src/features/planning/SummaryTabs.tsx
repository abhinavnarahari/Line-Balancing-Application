import { useEffect, useRef, useState } from "react";
import { BarChart3, CalendarClock, ClipboardList, Download, Gauge, Info, Layers, Package, Target, Upload } from "lucide-react";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { getErrorMessage } from "../../lib/api";
import { exportToExcel, readFromExcel } from "../../utils/excel";
import { excelDateToIso, RowErrors } from "../../utils/importParsing";
import { cn } from "../../utils/cn";
import { toLocalDateString } from "../../utils/date";
import { planningApi, type LineSummary, type PlanningMonth, type SapRow, type StyleSummary, type StyleSummaryRow } from "./api";
import { cellNumber } from "./mrpParsing";
import {
  ActionButton, CountBadge, DateFilter, EmptyHint, FilterSelect, KpiCard, KpiGrid, LegendItem, LoadingRows, Notice, Section, StatusPill, TableScroll, ToolbarDivider,
} from "./ui";
import { fmt, fulfilmentStatus, fulfilmentTone, longDate, numClass, pct, shortDate, tdClass, thClass, weekday } from "./format";

function Filters({ month, asOf, setAsOf, unit, setUnit, units }: {
  month: PlanningMonth; asOf: string; setAsOf: (s: string) => void; unit: string; setUnit: (s: string) => void; units: string[];
}) {
  return (
    <>
      <DateFilter label="As of" value={asOf} min={month.startDate} max={month.endDate} onChange={v => v && setAsOf(v)} />
      {units.length > 0 && (
        <FilterSelect label="Unit" value={unit} onChange={setUnit} options={[{ value: "", label: "All units" }, ...units.map(u => ({ value: u, label: u }))]} minWidth={96} />
      )}
    </>
  );
}

/** Coloured % pill for fulfilment-type numbers */
function PctPill({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return <span className="text-[#B5A897]">—</span>;
  const tone = fulfilmentStatus(value);
  return <StatusPill tone={tone}>{pct(value)}</StatusPill>;
}

/** Collapsible "how is this calculated" footnote under a table */
function HowCalculated({ children }: { children: React.ReactNode }) {
  return (
    <details className="group px-5 py-3 border-t border-[#F0EAE0] text-[12px] text-[#8C7E6E]">
      <summary className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-[#5C4D3E] hover:text-[#221912] list-none">
        <Info className="w-3.5 h-3.5" /> How these numbers are calculated
      </summary>
      <div className="mt-2 leading-relaxed max-w-5xl">{children}</div>
    </details>
  );
}

/* ── Style-wise fulfilment ──────────────────────────────────────────────── */

export function StyleSummaryTab({ month, canPlan, units }: { month: PlanningMonth; canPlan: boolean; units: string[] }) {
  const [data, setData] = useState<StyleSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [asOf, setAsOf] = useState("");
  const [unit, setUnit] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; title: string; text?: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoadError(null);
    try {
      setData(await planningApi.getStyleSummary(month.id, asOf || undefined, unit || undefined));
    } catch (err) {
      setLoadError(getErrorMessage(err));
    }
  };
  useEffect(() => { load(); }, [month.id, asOf, unit]); // eslint-disable-line react-hooks/exhaustive-deps

  const importSap = async (file: File | undefined) => {
    if (!file) return;
    if (fileRef.current) fileRef.current.value = "";
    setMessage(null);
    let raw: Record<string, unknown>[];
    try {
      raw = await readFromExcel<Record<string, unknown>>(file);
    } catch (err) {
      setMessage({ tone: "error", title: "Could not read the file", text: getErrorMessage(err) });
      return;
    }
    const errors = new RowErrors();
    const rows: SapRow[] = [];
    raw.forEach((r, i) => {
      const get = (...keys: string[]) => { for (const k of Object.keys(r)) if (keys.includes(k.trim().toLowerCase())) return r[k]; return undefined; };
      const date = excelDateToIso(get("date", "posting date", "output date"));
      const styleNo = String(get("style", "style no", "material") ?? "").trim();
      const qty = cellNumber(get("quantity", "qty", "output", "sap qty"));
      if (!date) errors.add(i, "Date is missing or not a date");
      if (!styleNo) errors.add(i, "Style is missing");
      if (qty === null || isNaN(qty) || qty < 0 || !Number.isInteger(qty)) errors.add(i, "Quantity must be a whole number, 0 or more");
      rows.push({ rowNumber: i + 2, date: date ?? "", unitCode: String(get("unit") ?? "").trim().toUpperCase(), styleNo, quantity: qty ?? 0 });
    });
    if (rows.length === 0) return setMessage({ tone: "error", title: "The file has no data rows" });
    if (!errors.ok) return setMessage({ tone: "error", title: "Nothing was imported. Fix these rows first:", text: errors.summary() });
    setImporting(true);
    try {
      const res = await planningApi.importSap(rows);
      setMessage({ tone: "ok", title: `Imported ${res.imported} SAP rows`, text: "Each date + unit + style replaces any earlier SAP figure." });
      await load();
    } catch (err) {
      setMessage({ tone: "error", title: "SAP import failed", text: getErrorMessage(err) });
    } finally {
      setImporting(false);
    }
  };

  if (loadError) return <LoadErrorPanel what="the style summary" message={loadError} onRetry={load} />;
  if (!data) return <Section title="Style-wise fulfilment"><LoadingRows label="Loading style summary…" /></Section>;

  const t = data.total;
  const daysPct = data.plannedDays ? (data.workedDays / data.plannedDays) * 100 : 0;
  const monthPct = t.allocation ? Math.round((t.actual / t.allocation) * 1000) / 10 : null;
  const behind = data.rows.filter(r => r.againstPlanPercent !== null && r.againstPlanPercent !== undefined && r.againstPlanPercent < 85).length;

  const exportRows = () => exportToExcel([...data.rows, t].map(r => ({
    Unit: r.unitCode ?? (r === t ? "TOTAL" : ""), Style: r.styleNo ?? "", "Vert. Grp": r.vertical ?? "", SMV: r.smv ?? "",
    ALLOCATION: r.allocation, "Pro.Plan": r.productionPlan, "Demand Vs Plan %": r.demandVsPlanPercent ?? "",
    "MTD PLAN": r.mtdPlan, "Act. Prod": r.actual, "Against PLAN %": r.againstPlanPercent ?? "", "Month Fulfil %": r.monthFulfilmentPercent ?? "",
    "Allocation/Day": r.perDayAllocation, "Act/Day": r.actualPerDay ?? "", ASK: r.askPerDay ?? "", "Act Eff %": r.actualEfficiencyPercent ?? "",
    SAP: r.sapQuantity ?? "", "Act − SAP": r.sapDifference ?? "",
  })), `Style_Summary_${month.code}_${data.asOf}`);

  const g = "border-l border-l-[#E6DDCE]";
  const cells = (r: StyleSummaryRow, total = false) => (
    <>
      <td className={cn(tdClass, numClass, g)}>{fmt(r.perDayAllocation)}</td>
      <td className={cn(tdClass, numClass, "font-semibold")}>{fmt(r.allocation)}</td>
      <td className={cn(tdClass, numClass, g)}>{fmt(r.productionPlan)}</td>
      <td className={cn(tdClass, numClass)}>{total ? <span className={cn("font-bold", fulfilmentTone(r.demandVsPlanPercent))}>{pct(r.demandVsPlanPercent)}</span> : <PctPill value={r.demandVsPlanPercent} />}</td>
      <td className={cn(tdClass, numClass, g)}>{fmt(r.mtdPlan)}</td>
      <td className={cn(tdClass, numClass, "font-bold")}>{fmt(r.actual)}</td>
      <td className={cn(tdClass, numClass)}>{total ? <span className={cn("font-bold", fulfilmentTone(r.againstPlanPercent))}>{pct(r.againstPlanPercent)}</span> : <PctPill value={r.againstPlanPercent} />}</td>
      <td className={cn(tdClass, numClass, fulfilmentTone(r.monthFulfilmentPercent))}>{pct(r.monthFulfilmentPercent)}</td>
      <td className={cn(tdClass, numClass, g)}>{fmt(r.actualPerDay)}</td>
      <td className={cn(tdClass, numClass, "font-semibold", r.askPerDay !== null && r.askPerDay !== undefined && r.askPerDay > r.perDayAllocation * 1.1 && "text-rose-700")}>{fmt(r.askPerDay)}</td>
      <td className={cn(tdClass, numClass)}>{pct(r.actualEfficiencyPercent)}</td>
      <td className={cn(tdClass, numClass, g)}>{fmt(r.sapQuantity)}</td>
      <td className={cn(tdClass, numClass, r.sapDifference ? "text-amber-700 font-semibold" : "text-[#8C7E6E]")}>{r.sapDifference === null || r.sapDifference === undefined ? "—" : fmt(r.sapDifference)}</td>
    </>
  );
  const group = cn(thClass, "h-8 text-center text-[11.5px] text-[#5C4D3E] border-b-[#F0EAE0]", g);

  return (
    <div className="space-y-5">
      <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => importSap(e.target.files?.[0])} />
      <KpiGrid cols={5}>
        <KpiCard label="Days worked" value={`${data.workedDays}`} unit={`of ${data.plannedDays}`} icon={<CalendarClock />} progress={daysPct}
          caption={`${data.balanceDays} balance days · as of ${longDate(data.asOf)}`} />
        <KpiCard label="Allocation" value={fmt(t.allocation)} unit="pcs" icon={<ClipboardList />} caption={`${fmt(t.perDayAllocation)} pcs per day`} />
        <KpiCard label="Actual production" value={fmt(t.actual)} unit="pcs" icon={<Package />} tone={fulfilmentStatus(monthPct)} progress={monthPct ?? 0}
          caption={`${pct(monthPct)} of the month allocation`} />
        <KpiCard label="Against MTD plan" value={pct(t.againstPlanPercent)} icon={<Target />} tone={fulfilmentStatus(t.againstPlanPercent)}
          caption={`MTD plan ${fmt(t.mtdPlan)} pcs`} />
        <KpiCard label="Actual efficiency" value={pct(t.actualEfficiencyPercent)} icon={<Gauge />} caption="Earned ÷ available minutes" />
      </KpiGrid>

      {message && (
        <Notice tone={message.tone} title={message.title} onDismiss={() => setMessage(null)}>
          {message.text && <span className="whitespace-pre-line">{message.text}</span>}
        </Notice>
      )}

      <Section
        title="Style-wise fulfilment"
        subtitle="Demand vs plan vs actual for each MRP style, month to date"
        badge={data.rows.length > 0 && (behind > 0 ? <StatusPill tone="critical">{behind} behind plan</StatusPill> : <CountBadge>{data.rows.length} styles</CountBadge>)}
        flush
        actions={
          <>
            <Filters month={month} asOf={asOf || data.asOf} setAsOf={setAsOf} unit={unit} setUnit={setUnit} units={units} />
            <ToolbarDivider />
            <ActionButton icon={<Download />} onClick={exportRows} disabled={!data.rows.length}>Export</ActionButton>
            {canPlan && (
              <ActionButton icon={<Upload />} loading={importing} onClick={() => fileRef.current?.click()} title="Excel with columns Date, Unit, Style, Quantity">
                Import SAP output
              </ActionButton>
            )}
          </>
        }
      >
        {data.rows.length === 0 ? (
          <EmptyHint icon={<Layers />} title={`No MRP${unit ? ` for ${unit}` : ""} in ${month.code} yet`}>Import the MRP sheet in step 2; the fulfilment fills in as production is recorded.</EmptyHint>
        ) : (
          <TableScroll maxHeight="62vh">
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className={cn(thClass, "h-8 border-b-[#F0EAE0]")} colSpan={4} />
                  <th className={group} colSpan={2}>Demand</th>
                  <th className={group} colSpan={2}>Plan</th>
                  <th className={group} colSpan={4}>Actual, month to date</th>
                  <th className={group} colSpan={3}>Daily rate</th>
                  <th className={group} colSpan={2}>SAP tally</th>
                </tr>
                <tr>
                  <th className={thClass}>Unit</th>
                  <th className={thClass}>Style</th>
                  <th className={thClass}>Vertical</th>
                  <th className={cn(thClass, numClass)}>SMV</th>
                  <th className={cn(thClass, numClass, g)}>Per day</th>
                  <th className={cn(thClass, numClass)}>Allocation</th>
                  <th className={cn(thClass, numClass, g)}>Line plan</th>
                  <th className={cn(thClass, numClass)}>vs demand</th>
                  <th className={cn(thClass, numClass, g)}>MTD plan</th>
                  <th className={cn(thClass, numClass)}>Actual</th>
                  <th className={cn(thClass, numClass)}>vs plan</th>
                  <th className={cn(thClass, numClass)}>Month</th>
                  <th className={cn(thClass, numClass, g)}>Act/day</th>
                  <th className={cn(thClass, numClass)}>Ask/day</th>
                  <th className={cn(thClass, numClass)}>Eff</th>
                  <th className={cn(thClass, numClass, g)}>SAP</th>
                  <th className={cn(thClass, numClass)}>Act − SAP</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map(r => (
                  <tr key={`${r.unitCode}-${r.styleId}`} className="hover:bg-[#FAF7F2]">
                    <td className={cn(tdClass, "text-[#8C7E6E]")}>{r.unitCode || "—"}</td>
                    <td className={cn(tdClass, "font-semibold")}>{r.styleNo}</td>
                    <td className={tdClass}>{r.vertical || "—"}</td>
                    <td className={cn(tdClass, numClass)}>{fmt(r.smv, 2)}</td>
                    {cells(r)}
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0">
                <tr className="[&>td]:bg-[#FAF7F2] [&>td]:font-bold [&>td]:border-t [&>td]:border-t-[#E6DDCE]">
                  <td className={tdClass} colSpan={4}>Total · {data.rows.length} styles</td>
                  {cells(t, true)}
                </tr>
              </tfoot>
            </table>
          </TableScroll>
        )}
        <HowCalculated>
          <b>Allocation</b> = MRP pieces/day × planned days. <b>Line plan vs demand</b> = line plan ÷ allocation. <b>MTD plan</b> = pieces/day × worked days.{" "}
          <b>Actual vs plan</b> = actual ÷ MTD plan. <b>Ask/day</b> = pieces per day still needed to reach the allocation (red when more than 10% above the daily allocation).{" "}
          <b>Eff</b> = output × SMV ÷ (tailors × shift minutes), on days with tailors entered. Actuals use the supervisor's day-end entry; where there is none, the finished
          garments from the recorded production runs.
        </HowCalculated>
      </Section>
    </div>
  );
}

/* ── Line-wise plan vs actual ───────────────────────────────────────────── */

export function LineSummaryTab({ month, units }: { month: PlanningMonth; units: string[] }) {
  const [data, setData] = useState<LineSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [asOf, setAsOf] = useState("");
  const [unit, setUnit] = useState("");
  const todayIso = toLocalDateString();

  const load = async () => {
    setLoadError(null);
    try {
      setData(await planningApi.getLineSummary(month.id, asOf || undefined, unit || undefined));
    } catch (err) {
      setLoadError(getErrorMessage(err));
    }
  };
  useEffect(() => { load(); }, [month.id, asOf, unit]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError) return <LoadErrorPanel what="the line summary" message={loadError} onRetry={load} />;
  if (!data) return <Section title="Line-wise plan vs actual"><LoadingRows label="Loading line summary…" /></Section>;

  const dates = month.workingDates;
  const totalPlan = data.rows.reduce((s, r) => s + r.productionPlan, 0);
  const tillDate = data.rows.reduce((s, r) => s + r.tillDatePlan, 0);
  const actual = data.rows.reduce((s, r) => s + r.actual, 0);
  const actualPct = tillDate ? Math.round((actual / tillDate) * 1000) / 10 : null;
  const lines = new Set(data.rows.map(r => r.lineId)).size;
  const effs = data.rows.map(r => r.averageEfficiencyPercent).filter((e): e is number => e !== null && e !== undefined);
  const avgEff = effs.length ? Math.round((effs.reduce((s, e) => s + e, 0) / effs.length) * 10) / 10 : null;

  const exportRows = () => exportToExcel(data.rows.map(r => {
    const out: Record<string, string | number> = {
      Combo: `${r.unitCode ?? ""}${r.styleNo}`, Unit: r.unitCode ?? "", Line: r.lineCode, Supervisor: r.supervisorName ?? "", Style: r.styleNo,
      SMV: r.smv ?? "", "Vert. Grp": r.vertical ?? "", "Pro.Plan": r.productionPlan, "TILL DATE PLAN": r.tillDatePlan,
      "Act. Prod": r.actual, "Avg. Eff %": r.averageEfficiencyPercent ?? "",
    };
    for (const c of r.days) {
      const d = shortDate(c.date);
      out[`${d} Plan`] = c.plan ?? "";
      out[`${d} Act`] = c.actual ?? "";
      out[`${d} T`] = c.tailors ?? "";
      out[`${d} H`] = c.helpers ?? "";
      out[`${d} Eff %`] = c.efficiencyPercent ?? "";
      out[`${d} Remarks`] = c.remarks ?? "";
    }
    return out;
  }), `Line_Wise_${month.code}_${data.asOf}`);

  return (
    <div className="space-y-5">
      <KpiGrid>
        <KpiCard label="Production plan" value={fmt(totalPlan)} unit="pcs" icon={<ClipboardList />} caption={`Whole month · ${lines} lines`} />
        <KpiCard label="Till-date plan" value={fmt(tillDate)} unit="pcs" icon={<CalendarClock />} caption={`${data.workedDays} worked days · as of ${longDate(data.asOf)}`} />
        <KpiCard label="Actual production" value={fmt(actual)} unit="pcs" icon={<Package />} tone={fulfilmentStatus(actualPct)} progress={actualPct ?? 0}
          caption={actualPct !== null ? `${pct(actualPct)} of the till-date plan` : "No plan up to this date"} />
        <KpiCard label="Average efficiency" value={pct(avgEff)} icon={<Gauge />} caption="Mean of the line-style rows with tailors entered" />
      </KpiGrid>

      <Section
        title="Line-wise plan vs actual"
        subtitle="Each day shows the plan, the actual (red when short) and the efficiency; hover a day for tailors, helpers and remarks"
        badge={data.rows.length > 0 && <CountBadge>{data.rows.length} rows</CountBadge>}
        flush
        actions={
          <>
            <Filters month={month} asOf={asOf || data.asOf} setAsOf={setAsOf} unit={unit} setUnit={setUnit} units={units} />
            <ToolbarDivider />
            <ActionButton icon={<Download />} onClick={exportRows} disabled={!data.rows.length}>Export</ActionButton>
          </>
        }
      >
        {data.rows.length === 0 ? (
          <EmptyHint icon={<BarChart3 />} title={`Nothing planned or produced on ${unit ? `${unit} ` : ""}lines in ${month.code} yet`}>
            Build the line plan in step 3; actuals appear as supervisors record production.
          </EmptyHint>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-2.5 border-b border-[#F0EAE0] bg-[#FDFBF8]">
              <span className="inline-flex items-center gap-1.5 text-[12px] text-[#8C7E6E]">
                <span className="inline-flex flex-col items-end leading-none text-[10px] font-semibold border border-[#E6DDCE] rounded px-1 py-0.5 bg-white">
                  <span className="text-[#8C7E6E]">plan</span><span className="text-[#221912]">actual</span>
                </span>
                Day cell
              </span>
              <LegendItem swatch="bg-rose-100 ring-1 ring-rose-300">Actual short of plan</LegendItem>
              <LegendItem swatch="bg-amber-100 ring-1 ring-amber-300">Changeover day</LegendItem>
              <LegendItem swatch="bg-[#FBF5EF] ring-1 ring-[#EBD9C8]">Today</LegendItem>
            </div>
            <TableScroll maxHeight="64vh">
              <table className="border-collapse text-left">
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className={cn(thClass, "sticky left-0 z-30 min-w-[150px] w-[150px]")}>Line</th>
                    <th className={cn(thClass, "sticky left-[150px] z-30 min-w-[100px] w-[100px] border-r border-r-[#E6DDCE]")}>Style</th>
                    <th className={cn(thClass, numClass)}>Plan</th>
                    <th className={cn(thClass, numClass)}>Till date</th>
                    <th className={cn(thClass, numClass)}>Actual</th>
                    <th className={cn(thClass, numClass)}>Avg eff</th>
                    {dates.map(d => (
                      <th key={d} className={cn(thClass, "text-center min-w-[72px] h-12 leading-tight border-l border-l-[#F0EAE0]", d === todayIso && "bg-[#F6E9DC] text-[#7A452D]")}>
                        <div className="font-bold">{shortDate(d)}</div>
                        <div className="text-[11px] font-medium">{d === todayIso ? "Today" : weekday(d)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map(r => {
                    const byDate = new Map(r.days.map(c => [c.date, c]));
                    const rowPct = r.tillDatePlan ? (r.actual / r.tillDatePlan) * 100 : null;
                    return (
                      <tr key={`${r.lineId}-${r.styleId}`} className="group">
                        <td className={cn(tdClass, "sticky left-0 z-10 bg-white group-hover:bg-[#FDFBF8] w-[150px]")}>
                          <div className="font-bold">{r.lineCode}</div>
                          <div className="text-[11.5px] text-[#8C7E6E] truncate max-w-[130px]">{[r.unitCode, r.supervisorName].filter(Boolean).join(" · ") || "—"}</div>
                        </td>
                        <td className={cn(tdClass, "sticky left-[150px] z-10 bg-white group-hover:bg-[#FDFBF8] font-semibold border-r border-r-[#E6DDCE]")}>{r.styleNo}</td>
                        <td className={cn(tdClass, numClass)}>{fmt(r.productionPlan)}</td>
                        <td className={cn(tdClass, numClass)}>{fmt(r.tillDatePlan)}</td>
                        <td className={cn(tdClass, numClass, "font-bold", fulfilmentTone(rowPct))}>{fmt(r.actual)}</td>
                        <td className={cn(tdClass, numClass)}>{pct(r.averageEfficiencyPercent)}</td>
                        {dates.map(d => {
                          const c = byDate.get(d);
                          const hasActual = c && c.actual !== null && c.actual !== undefined;
                          const short = c && c.plan && hasActual && (c.actual as number) < c.plan;
                          return (
                            <td key={d}
                              className={cn(tdClass, "text-right py-1.5 border-l border-l-[#F0EAE0] leading-tight", d === todayIso && "bg-[#FDF6EF]", c?.changeover && "bg-amber-50", short && "bg-rose-50/60")}
                              title={c ? [`Plan ${c.plan ?? "—"}`, `Actual ${c.actual ?? "—"}${c.source === "RUNS" ? " (from production runs)" : c.source === "DAY_END" ? " (day-end entry)" : ""}`,
                                c.tailors ? `Tailors ${c.tailors} · helpers ${c.helpers ?? 0}` : "", c.efficiencyPercent ? `Eff ${c.efficiencyPercent}%` : "", c.remarks ?? ""].filter(Boolean).join("\n") : undefined}>
                              {c ? (
                                <>
                                  <div className="text-[11px] text-[#8C7E6E]">{c.plan ? fmt(c.plan) : "·"}</div>
                                  <div className={cn("font-semibold", short ? "text-rose-700" : "text-[#221912]")}>{hasActual ? fmt(c.actual) : ""}</div>
                                  {c.efficiencyPercent ? <div className="text-[11px] text-[#8C7E6E]">{c.efficiencyPercent}%</div> : null}
                                </>
                              ) : null}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          </>
        )}
      </Section>
    </div>
  );
}
