import { useMemo, useState } from "react";
import { CalendarCheck2, Plus, Trash2 } from "lucide-react";
import { useSubmitGuard } from "../../utils/useSubmitGuard";
import type { Holiday, MonthRequest, PlanningMonth } from "./api";
import { ActionButton, Field, FormSection, IconButton, Notice } from "./ui";
import { countWorkingDays, fmt, inputClass } from "./format";
import { cn } from "../../utils/cn";

export function MonthForm({ initial, onSubmit, onCancel }: {
  initial?: PlanningMonth | null;
  onSubmit: (m: MonthRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const [code, setCode] = useState(initial?.code ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [startDate, setStartDate] = useState(initial?.startDate ?? "");
  const [endDate, setEndDate] = useState(initial?.endDate ?? "");
  const [plannedDays, setPlannedDays] = useState<string>(initial?.plannedDaysOverride ? String(initial.plannedDaysOverride) : "");
  const [sundayOff, setSundayOff] = useState(initial?.sundayOff ?? true);
  const [overPlan, setOverPlan] = useState<string>(initial ? String(initial.overPlanPercent ?? 0) : "0");
  const [status, setStatus] = useState(initial?.status ?? "DRAFT");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [holidays, setHolidays] = useState<Holiday[]>(initial?.holidays ?? []);
  const [localError, setLocalError] = useState<string | null>(null);
  const submit = useSubmitGuard();

  const working = useMemo(
    () => countWorkingDays(startDate, endDate, sundayOff, holidays.map(h => h.date).filter(Boolean)),
    [startDate, endDate, sundayOff, holidays]
  );
  const calendarDays = startDate && endDate && endDate >= startDate
    ? Math.round((new Date(`${endDate}T00:00:00`).getTime() - new Date(`${startDate}T00:00:00`).getTime()) / 86400000) + 1 : 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (endDate < startDate) return setLocalError("The end date can't be before the start date.");
    const dates = holidays.map(h => h.date);
    if (dates.some(d => !d)) return setLocalError("Every holiday needs a date (or remove the empty row).");
    if (new Set(dates).size !== dates.length) return setLocalError("A holiday date is listed twice.");
    if (dates.some(d => d < startDate || d > endDate)) return setLocalError("Every holiday must fall within the month's dates.");
    const pd = plannedDays.trim() === "" ? null : Number(plannedDays);
    if (pd !== null && (!Number.isInteger(pd) || pd < 1)) return setLocalError("Planned days must be a whole number of at least 1.");
    const op = Number(overPlan);
    if (isNaN(op) || op < 0 || op > 50) return setLocalError("Over-plan % must be between 0 and 50.");
    submit.run(() => onSubmit({
      code: code.trim(), name: name.trim() || undefined, startDate, endDate, plannedDays: pd, sundayOff,
      overPlanPercent: op, status, notes: notes.trim() || undefined, holidays,
    }));
  };

  const full = cn(inputClass, "w-full");

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <FormSection title="Month" description="The code your PPC team uses, e.g. M10.">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field label="Month code" required>
            <input className={full} required maxLength={20} value={code} onChange={e => setCode(e.target.value)} placeholder="e.g. M10" />
          </Field>
          <Field label="Name" className="sm:col-span-2">
            <input className={full} maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. December–January plan" />
          </Field>
          <Field label="Start date" required>
            <input type="date" className={full} required value={startDate} onChange={e => setStartDate(e.target.value)} />
          </Field>
          <Field label="End date" required>
            <input type="date" className={full} required value={endDate} min={startDate || undefined} onChange={e => setEndDate(e.target.value)} />
          </Field>
          <Field label="Status">
            <select className={full} value={status} onChange={e => setStatus(e.target.value)}>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="CLOSED">Closed</option>
            </select>
          </Field>
        </div>
      </FormSection>

      <FormSection title="Working calendar" description="Days that are not worked are never planned.">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field label="Planned days" hint="Leave blank to use the working days.">
            <input type="number" min={1} className={full} value={plannedDays} onChange={e => setPlannedDays(e.target.value)} placeholder={`${working} (working days)`} />
          </Field>
          <Field label="Over-plan %" hint="Extra added to the suggested line plan (0–50).">
            <input type="number" min={0} max={50} step="0.5" className={full} value={overPlan} onChange={e => setOverPlan(e.target.value)} />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold text-[#5C4D3E]">Weekly off</span>
            <label className="flex items-center gap-2.5 h-9 px-3 rounded-lg border border-[#E6DDCE] bg-white cursor-pointer hover:bg-[#FAF7F2]">
              <input type="checkbox" className="accent-[#9C5B3C] w-4 h-4" checked={sundayOff} onChange={e => setSundayOff(e.target.checked)} />
              <span className="text-[13px] text-[#221912]">Sundays are off</span>
            </label>
          </div>
        </div>

        <div className="rounded-xl border border-[#E6DDCE] overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[#FAF7F2] border-b border-[#E6DDCE]">
            <span className="text-[12.5px] font-semibold text-[#5C4D3E]">Holidays {holidays.length > 0 && <span className="text-[#8C7E6E] font-normal">· {holidays.length}</span>}</span>
            <ActionButton variant="ghost" icon={<Plus />} onClick={() => setHolidays(h => [...h, { date: "", description: "" }])}>Add holiday</ActionButton>
          </div>
          {holidays.length === 0 ? (
            <p className="px-4 py-4 text-[12.5px] text-[#8C7E6E]">No holidays. Add festival days so they aren't planned.</p>
          ) : (
            <div className="divide-y divide-[#F0EAE0]">
              {holidays.map((h, i) => (
                <div key={i} className="flex items-center gap-2 px-3 py-2">
                  <input type="date" aria-label="Holiday date" className={cn(inputClass, "w-44")} value={h.date} min={startDate || undefined} max={endDate || undefined}
                    onChange={e => setHolidays(list => list.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} />
                  <input className={cn(inputClass, "flex-1 min-w-0")} aria-label="Holiday name" maxLength={150} value={h.description ?? ""} placeholder="e.g. Sankranti"
                    onChange={e => setHolidays(list => list.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                  <IconButton label="Remove holiday" tone="danger" onClick={() => setHolidays(list => list.filter((_, j) => j !== i))}><Trash2 /></IconButton>
                </div>
              ))}
            </div>
          )}
        </div>
      </FormSection>

      <Field label="Notes">
        <textarea className={cn(inputClass, "w-full h-20 py-2 resize-y")} value={notes} onChange={e => setNotes(e.target.value)} />
      </Field>

      <div className="flex items-center gap-4 rounded-xl border border-[#EBD9C8] bg-[#FBF5EF] px-4 py-3">
        <span className="shrink-0 w-10 h-10 rounded-lg bg-white border border-[#EBD9C8] text-[#9C5B3C] flex items-center justify-center"><CalendarCheck2 className="w-5 h-5" /></span>
        <div className="text-[12.5px] text-[#5C4D3E] leading-snug">
          <div className="text-[14px] font-bold text-[#221912] tabular-nums">
            {working} working days{calendarDays ? <span className="font-medium text-[#8C7E6E]"> of {fmt(calendarDays)} calendar days</span> : null}
          </div>
          Allocation per style = MRP pieces per day × <b>{plannedDays || working}</b> planned days
          {Number(overPlan) > 0 ? <>; the suggested line plan adds {overPlan}% on top</> : null}.
        </div>
      </div>
      {(localError || submit.error) && <Notice tone="error">{localError || submit.error}</Notice>}

      <div className="flex justify-end gap-2 pt-4 border-t border-[#F0EAE0]">
        <ActionButton variant="ghost" onClick={onCancel}>Cancel</ActionButton>
        <ActionButton type="submit" variant="primary" loading={submit.saving}>{initial ? "Save month" : "Create month"}</ActionButton>
      </div>
    </form>
  );
}
