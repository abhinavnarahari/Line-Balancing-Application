import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BarChart3, CalendarDays, CalendarPlus, ClipboardList, Edit2, Grid3x3, Rows3, Trash2 } from "lucide-react";
import { Modal } from "../../components/ui/Modal";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { getErrorMessage } from "../../lib/api";
import { useCanPlan } from "../../features/auth/AuthContext";
import { cn } from "../../utils/cn";
import { planningApi, type MonthRequest, type PlanningMonth } from "../../features/planning/api";
import { MonthForm } from "../../features/planning/MonthForm";
import { MrpTab } from "../../features/planning/MrpTab";
import { PlanGridTab } from "../../features/planning/PlanGridTab";
import { LineSummaryTab, StyleSummaryTab } from "../../features/planning/SummaryTabs";
import {
  ActionButton, DashboardHeader, EmptyHint, KpiCard, KpiGrid, LegendItem, LoadingRows, MetaChip, PageShell, Section, StepTabs,
} from "../../features/planning/ui";
import { fmt, longDate, rangeLabel, shortDate } from "../../features/planning/format";
import { linesApi } from "../../features/lines/api";

type Tab = "calendar" | "mrp" | "plan" | "styles" | "lines";
const TABS: Tab[] = ["calendar", "mrp", "plan", "styles", "lines"];

const STATUS_TONE: Record<string, "good" | "warn" | "neutral"> = { ACTIVE: "good", DRAFT: "warn", CLOSED: "neutral" };
const STATUS_LABEL: Record<string, string> = { ACTIVE: "Active", DRAFT: "Draft", CLOSED: "Closed" };

export function MonthlyPlanningPage() {
  const canPlan = useCanPlan();
  const [params, setParams] = useSearchParams();
  const [months, setMonths] = useState<PlanningMonth[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PlanningMonth | null>(null);
  const [lineUnits, setLineUnits] = useState<string[]>([]);
  const [mrpUnits, setMrpUnits] = useState<string[]>([]);
  const rawTab = params.get("tab") as Tab | null;
  const tab: Tab = rawTab && TABS.includes(rawTab) ? rawTab : "plan";
  const selectedId = Number(params.get("month")) || null;

  const setQuery = (next: { month?: number | null; tab?: Tab }) => {
    setParams(prev => {
      const p = new URLSearchParams(prev);
      if (next.month !== undefined) { if (next.month) p.set("month", String(next.month)); else p.delete("month"); }
      if (next.tab) p.set("tab", next.tab);
      return p;
    }, { replace: true });
  };

  const load = async (focusId?: number) => {
    setLoadError(null);
    try {
      const list = await planningApi.getMonths();
      setMonths(list);
      const wanted = focusId ?? selectedId;
      if (list.length && !list.some(m => m.id === wanted)) {
        const today = new Date().toISOString().slice(0, 10);
        const current = list.find(m => m.startDate <= today && m.endDate >= today) ?? list[0];
        setQuery({ month: current.id });
      }
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    linesApi.getLines(true)
      .then(ls => setLineUnits([...new Set(ls.map(l => (l.unitCode ?? "").trim().toUpperCase()).filter(Boolean))]))
      .catch(() => setLineUnits([]));
  }, []);

  const month = months.find(m => m.id === selectedId) ?? null;
  useEffect(() => {
    if (!month) return;
    planningApi.getMrp(month.id)
      .then(rows => setMrpUnits([...new Set(rows.map(r => (r.unitCode ?? "").toUpperCase()).filter(Boolean))]))
      .catch(() => setMrpUnits([]));
  }, [month?.id, month?.mrpLineCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const units = useMemo(() => [...new Set([...lineUnits, ...mrpUnits])].sort(), [lineUnits, mrpUnits]);

  const save = async (req: MonthRequest) => {
    const wasEditing = !!editing;
    const saved = editing ? await planningApi.updateMonth(editing.id, req) : await planningApi.createMonth(req);
    setFormOpen(false);
    setEditing(null);
    await load(saved.id);
    setQuery({ month: saved.id, tab: wasEditing ? undefined : "mrp" });
  };

  const remove = async (m: PlanningMonth) => {
    if (!window.confirm(`Delete planning month ${m.code}? Its MRP and line plan are deleted too. Day-end outputs, losses and job orders are kept.`)) return;
    try {
      await planningApi.deleteMonth(m.id);
      setQuery({ month: null });
      await load();
    } catch (err) {
      window.alert(getErrorMessage(err));
    }
  };

  const openNew = () => { setEditing(null); setFormOpen(true); };
  const planCoverage = month && month.mrpAllocation > 0 ? Math.round((month.plannedQuantity / month.mrpAllocation) * 100) : null;

  return (
    <PageShell>
      <DashboardHeader
        title="Monthly Production Plan"
        subtitle="Import the PPC MRP, plan every line day by day, and track style-wise fulfilment against the allocation."
        meta={month && (
          <>
            <MetaChip tone={STATUS_TONE[month.status] ?? "neutral"}>{STATUS_LABEL[month.status] ?? month.status}</MetaChip>
            <MetaChip icon={<CalendarDays className="w-3.5 h-3.5" />}>{rangeLabel(month.startDate, month.endDate)}</MetaChip>
            <MetaChip>{month.workingDays} working · {month.plannedDays} planned days</MetaChip>
            {month.overPlanPercent > 0 && <MetaChip tone="brand">+{month.overPlanPercent}% over-plan</MetaChip>}
          </>
        )}
        actions={
          <>
            {months.length > 0 && (
              <label className="inline-flex items-center h-9 rounded-lg border border-[#E6DDCE] bg-white pl-3 pr-1 hover:border-[#D6C7B3]">
                <span className="text-[12px] text-[#8C7E6E]">Month</span>
                <select aria-label="Planning month" value={selectedId ?? ""} onChange={e => setQuery({ month: Number(e.target.value) })}
                  className="select-bare h-full pl-1.5 text-[13px] font-semibold text-[#221912] min-w-[190px]">
                  {months.map(m => <option key={m.id} value={m.id}>{m.code}{m.name ? ` · ${m.name}` : ""} ({shortDate(m.startDate)} – {shortDate(m.endDate)})</option>)}
                </select>
              </label>
            )}
            {canPlan && <ActionButton variant="primary" icon={<CalendarPlus />} onClick={openNew}>New planning month</ActionButton>}
          </>
        }
      />

      {loadError ? (
        <LoadErrorPanel what="the planning months" message={loadError} onRetry={() => load()} />
      ) : loading ? (
        <Section title="Planning months"><LoadingRows /></Section>
      ) : months.length === 0 ? (
        <Section title="Get started" subtitle="Four steps, the same as the PPC Excel workflow">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { n: 1, t: "Create the planning month", d: "Dates, Sundays off, holidays and the planned days (e.g. 24)." },
              { n: 2, t: "Import the MRP sheet", d: "The PPC Excel as it is: pieces per day for each unit and style." },
              { n: 3, t: "Suggest the line plan", d: "Lines filled day by day from capacity; edit any cell." },
              { n: 4, t: "Track fulfilment", d: "Day-end output against plan, style by style and line by line." },
            ].map(s => (
              <div key={s.n} className="rounded-xl border border-[#E6DDCE] bg-[#FAF7F2] p-4">
                <div className="w-7 h-7 rounded-lg bg-[#9C5B3C] text-white text-[12px] font-bold flex items-center justify-center">{s.n}</div>
                <div className="mt-3 text-[13.5px] font-bold text-[#221912]">{s.t}</div>
                <div className="mt-1 text-[12.5px] text-[#8C7E6E] leading-relaxed">{s.d}</div>
              </div>
            ))}
          </div>
          <div className="mt-5 flex justify-center">
            {canPlan
              ? <ActionButton variant="primary" icon={<CalendarPlus />} onClick={openNew}>Create the first planning month</ActionButton>
              : <p className="text-[13px] text-[#8C7E6E]">An IE or production manager sets up the planning months.</p>}
          </div>
        </Section>
      ) : month && (
        <>
          <StepTabs<Tab>
            value={tab}
            onChange={t => setQuery({ tab: t })}
            steps={[
              { id: "calendar", label: "Calendar", icon: <CalendarDays />, done: true, detail: `${month.workingDays} working days` },
              { id: "mrp", label: "MRP", icon: <ClipboardList />, done: month.mrpLineCount > 0, detail: month.mrpLineCount ? `${month.mrpLineCount} styles · ${fmt(month.mrpAllocation)} pcs` : "Not imported" },
              { id: "plan", label: "Line plan", icon: <Grid3x3 />, done: month.planEntryCount > 0, detail: month.planEntryCount ? `${fmt(month.plannedQuantity)} pcs${planCoverage !== null ? ` · ${planCoverage}%` : ""}` : "Not planned" },
              { id: "styles", label: "Style fulfilment", icon: <BarChart3 />, detail: "Plan vs actual by style" },
              { id: "lines", label: "Line-wise", icon: <Rows3 />, detail: "Daily plan vs actual" },
            ]}
          />
          {tab === "calendar" && <CalendarTab month={month} canPlan={canPlan} onEdit={() => { setEditing(month); setFormOpen(true); }} onDelete={() => remove(month)} />}
          {tab === "mrp" && <MrpTab month={month} canPlan={canPlan} onChanged={() => load()} />}
          {tab === "plan" && <PlanGridTab key={month.id} month={month} canPlan={canPlan} onChanged={() => load()} />}
          {tab === "styles" && <StyleSummaryTab key={month.id} month={month} canPlan={canPlan} units={units} />}
          {tab === "lines" && <LineSummaryTab key={month.id} month={month} units={units} />}
        </>
      )}

      <Modal isOpen={formOpen} onClose={() => { setFormOpen(false); setEditing(null); }}
        title={editing ? `Edit ${editing.code}` : "New planning month"} subtitle="Dates, working days and holidays used for the allocation" maxWidth="max-w-2xl">
        {formOpen && <MonthForm initial={editing} onSubmit={save} onCancel={() => { setFormOpen(false); setEditing(null); }} />}
      </Modal>
    </PageShell>
  );
}

function CalendarTab({ month, canPlan, onEdit, onDelete }: { month: PlanningMonth; canPlan: boolean; onEdit: () => void; onDelete: () => void }) {
  const working = new Set(month.workingDates);
  const holidays = new Map(month.holidays.map(h => [h.date, h.description]));
  const today = new Date().toISOString().slice(0, 10);
  const days: string[] = [];
  for (let d = new Date(`${month.startDate}T00:00:00`); d <= new Date(`${month.endDate}T00:00:00`); d.setDate(d.getDate() + 1)) {
    days.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  const lead = (new Date(`${month.startDate}T00:00:00`).getDay() + 6) % 7; // Monday-first grid
  const offDays = month.calendarDays - month.workingDays - month.holidays.length;

  return (
    <div className="space-y-5">
      <KpiGrid>
        <KpiCard label="Calendar days" value={month.calendarDays} caption={rangeLabel(month.startDate, month.endDate)} icon={<CalendarDays />} />
        <KpiCard label="Working days" value={month.workingDays} caption={`${offDays} ${month.sundayOff ? "Sundays" : "days"} off · ${month.holidays.length} holiday${month.holidays.length === 1 ? "" : "s"}`} />
        <KpiCard label="Planned days" value={month.plannedDays} caption={month.plannedDaysOverride ? "Set for the allocation" : "Same as the working days"} />
        <KpiCard label="Over-plan" value={`${month.overPlanPercent}%`} caption="Added on top by the suggested plan" />
      </KpiGrid>

      <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        <Section title="Working calendar" subtitle="Green days are planned; Sundays and holidays are skipped"
          actions={<div className="flex flex-wrap gap-3"><LegendItem swatch="bg-emerald-100 border border-emerald-300">Working</LegendItem><LegendItem swatch="bg-rose-100 border border-rose-300">Holiday</LegendItem><LegendItem swatch="bg-[#F6F1E8] border border-[#E6DDCE]">Off</LegendItem></div>}>
          <div className="grid grid-cols-7 gap-2">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => <div key={d} className="text-center text-[12px] font-semibold text-[#8C7E6E] pb-1">{d}</div>)}
            {Array.from({ length: lead }).map((_, i) => <div key={`lead-${i}`} />)}
            {days.map(d => {
              const holiday = holidays.get(d);
              const isHoliday = holiday !== undefined;
              const isWorking = working.has(d);
              const date = new Date(`${d}T00:00:00`);
              return (
                <div key={d} title={isHoliday ? holiday || "Holiday" : isWorking ? "Working day" : "Off"}
                  className={cn("relative rounded-xl border px-2 py-2 min-h-[58px] flex flex-col",
                    isHoliday ? "bg-rose-50 border-rose-200" : isWorking ? "bg-emerald-50/70 border-emerald-200" : "bg-[#FAF7F2] border-[#EFE8DD]",
                    d === today && "ring-2 ring-[#9C5B3C] ring-offset-1")}>
                  <span className={cn("text-[13px] font-bold tabular-nums", isHoliday ? "text-rose-800" : isWorking ? "text-emerald-900" : "text-[#B5A897]")}>
                    {date.getDate()}
                    {date.getDate() === 1 || d === month.startDate ? <span className="ml-1 text-[11px] font-semibold">{date.toLocaleString("en-GB", { month: "short" })}</span> : null}
                  </span>
                  <span className={cn("mt-auto text-[10.5px] leading-tight truncate", isHoliday ? "text-rose-700" : "text-[#B5A897]")}>
                    {isHoliday ? holiday || "Holiday" : isWorking ? "" : "Off"}
                  </span>
                </div>
              );
            })}
          </div>
        </Section>

        <Section title="Month details" actions={canPlan && <ActionButton icon={<Edit2 />} onClick={onEdit}>Edit</ActionButton>}>
          <dl className="space-y-3 text-[13px]">
            {[
              ["Code", month.code],
              ["Name", month.name || "—"],
              ["Dates", `${longDate(month.startDate)} – ${longDate(month.endDate)}`],
              ["Sundays", month.sundayOff ? "Off" : "Worked"],
              ["Status", STATUS_LABEL[month.status] ?? month.status],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4"><dt className="text-[#8C7E6E]">{k}</dt><dd className="font-semibold text-[#221912] text-right">{v}</dd></div>
            ))}
          </dl>
          <div className="mt-5 pt-4 border-t border-[#F0EAE0]">
            <div className="text-[12.5px] font-semibold text-[#5C4D3E] mb-2">Holidays</div>
            {month.holidays.length === 0 ? (
              <EmptyHint title="No holidays">{canPlan ? "Add festival days with Edit so they aren't planned." : undefined}</EmptyHint>
            ) : (
              <ul className="space-y-1.5">
                {month.holidays.map(h => (
                  <li key={h.date} className="flex justify-between gap-3 text-[13px]">
                    <span className="text-[#221912]">{h.description || "Holiday"}</span>
                    <span className="text-[#8C7E6E] tabular-nums">{longDate(h.date)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {month.notes && <p className="mt-4 pt-4 border-t border-[#F0EAE0] text-[12.5px] text-[#5C4D3E] leading-relaxed">{month.notes}</p>}
          {canPlan && (
            <div className="mt-5 pt-4 border-t border-[#F0EAE0]">
              <ActionButton variant="danger" icon={<Trash2 />} onClick={onDelete}>Delete month</ActionButton>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
