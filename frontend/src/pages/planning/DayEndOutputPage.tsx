import { useEffect, useMemo, useState } from "react";
import { AlertOctagon, Check, ClipboardCheck, Factory, Package, Plus, RotateCcw, Save, Target, Trash2 } from "lucide-react";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { getErrorMessage } from "../../lib/api";
import { toLocalDateString } from "../../utils/date";
import { cn } from "../../utils/cn";
import { linesApi, type SewingLine } from "../../features/lines/api";
import { stylesApi, type Style } from "../../features/styles/api";
import { lineOutputApi, LOSS_REASON_LABELS, type LineDayOutputRow, type LineLoss } from "../../features/planning/api";
import {
  ActionButton, CountBadge, DashboardHeader, DayStepper, EmptyHint, Field, IconButton, KpiCard, KpiGrid, LoadingRows, MetaChip, Notice, PageShell, Section, StatusPill, TableScroll,
} from "../../features/planning/ui";
import { fmt, fulfilmentStatus, inputClass, longDate, numClass, pct, tdClass, thClass } from "../../features/planning/format";

interface Draft { outputQty: string; tailors: string; helpers: string; remarks: string }

const key = (r: { lineId: number; styleId: number }) => `${r.lineId}-${r.styleId}`;
const toDraft = (r: LineDayOutputRow): Draft => ({
  outputQty: r.outputQty !== null && r.outputQty !== undefined ? String(r.outputQty) : r.runsQty ? String(r.runsQty) : "",
  tailors: r.tailors ? String(r.tailors) : "",
  helpers: r.helpers !== null && r.helpers !== undefined ? String(r.helpers) : "",
  remarks: r.remarks ?? "",
});
const sameDraft = (a: Draft, b: Draft) => a.outputQty === b.outputQty && a.tailors === b.tailors && a.helpers === b.helpers && a.remarks.trim() === b.remarks.trim();

const cellInput = cn(inputClass, "h-8 text-right tabular-nums");

export function DayEndOutputPage() {
  const today = toLocalDateString();
  const [date, setDate] = useState(today);
  const [rows, setRows] = useState<LineDayOutputRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [lines, setLines] = useState<SewingLine[]>([]);
  const [styles, setStyles] = useState<Style[]>([]);
  const [addLine, setAddLine] = useState("");
  const [addStyle, setAddStyle] = useState("");
  const [losses, setLosses] = useState<LineLoss[]>([]);
  const [lossForm, setLossForm] = useState({ lineId: "", styleId: "", reason: "JO_RELEASE_DELAY", lostQty: "", lostMinutes: "", remarks: "" });
  const [savingLoss, setSavingLoss] = useState(false);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [day, dayLosses] = await Promise.all([lineOutputApi.getDay(date), lineOutputApi.getLosses(date, date)]);
      setRows(day);
      setDrafts(Object.fromEntries(day.map(r => [key(r), toDraft(r)])));
      setLosses(dayLosses);
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    linesApi.getLines(true).then(setLines).catch(() => setLines([]));
    stylesApi.getStyles(true).then(setStyles).catch(() => setStyles([]));
  }, []);

  const totals = useMemo(() => rows.reduce((t, r) => ({
    plan: t.plan + (r.plannedQty ?? 0),
    output: t.output + (r.outputQty ?? r.runsQty ?? 0),
    entered: t.entered + (r.id ? 1 : 0),
  }), { plan: 0, output: 0, entered: 0 }), [rows]);
  const lostQty = losses.reduce((s, l) => s + (l.lostQty ?? 0), 0);
  const lostMin = losses.reduce((s, l) => s + (l.lostMinutes ?? 0), 0);
  const outputPct = totals.plan ? Math.round((totals.output / totals.plan) * 1000) / 10 : null;
  const pending = rows.length - totals.entered;

  const setDraft = (k: string, patch: Partial<Draft>) => setDrafts(d => ({ ...d, [k]: { ...d[k], ...patch } }));

  const save = async (r: LineDayOutputRow) => {
    const k = key(r);
    const d = drafts[k];
    const output = Number(d.outputQty);
    const tailors = d.tailors === "" ? null : Number(d.tailors);
    const helpers = d.helpers === "" ? null : Number(d.helpers);
    if (d.outputQty === "" || !Number.isInteger(output) || output < 0) return setMessage({ tone: "error", text: `${r.lineCode} · ${r.styleNo}: enter the output as a whole number.` });
    if (output > 0 && (!tailors || !Number.isInteger(tailors) || tailors < 1)) return setMessage({ tone: "error", text: `${r.lineCode} · ${r.styleNo}: enter how many tailors worked.` });
    if (helpers !== null && (!Number.isInteger(helpers) || helpers < 0)) return setMessage({ tone: "error", text: `${r.lineCode} · ${r.styleNo}: helpers must be 0 or more.` });
    setSavingKey(k);
    setMessage(null);
    try {
      await lineOutputApi.save({ date, lineId: r.lineId, styleId: r.styleId, outputQty: output, tailors, helpers, remarks: d.remarks.trim() || undefined });
      setMessage({ tone: "ok", text: `Saved ${r.lineCode} · ${r.styleNo}: ${fmt(output)} pcs.` });
      await load();
    } catch (err) {
      setMessage({ tone: "error", text: getErrorMessage(err) });
    } finally {
      setSavingKey(null);
    }
  };

  const reset = async (r: LineDayOutputRow) => {
    if (!r.id || !window.confirm(`Remove the day-end entry for ${r.lineCode} · ${r.styleNo}? The line's output will come from the recorded production runs again.`)) return;
    try {
      await lineOutputApi.remove(r.id);
      await load();
    } catch (err) {
      setMessage({ tone: "error", text: getErrorMessage(err) });
    }
  };

  const addRow = () => {
    const line = lines.find(l => String(l.id) === addLine);
    const style = styles.find(s => String(s.id) === addStyle);
    if (!line || !style) return;
    if (rows.some(r => r.lineId === Number(line.id) && r.styleId === Number(style.id))) {
      setMessage({ tone: "error", text: `${line.lineCode} · ${style.styleNo} is already listed.` });
      return;
    }
    const r: LineDayOutputRow = { date, lineId: Number(line.id), lineCode: line.lineCode, lineName: line.lineName, unitCode: line.unitCode,
      supervisorName: line.supervisorName, styleId: Number(style.id), styleNo: style.styleNo };
    setRows(list => [...list, r]);
    setDrafts(d => ({ ...d, [key(r)]: toDraft(r) }));
    setAddLine("");
    setAddStyle("");
  };

  const saveLoss = async () => {
    if (!lossForm.lineId) return setMessage({ tone: "error", text: "Choose the line for the loss." });
    const qty = lossForm.lostQty === "" ? null : Number(lossForm.lostQty);
    const minutes = lossForm.lostMinutes === "" ? null : Number(lossForm.lostMinutes);
    if ((qty === null || qty === 0) && (minutes === null || minutes === 0)) return setMessage({ tone: "error", text: "Enter the pieces lost, the minutes lost, or both." });
    if ((qty !== null && (!Number.isInteger(qty) || qty < 0)) || (minutes !== null && (!Number.isInteger(minutes) || minutes < 0))) {
      return setMessage({ tone: "error", text: "Lost pieces and minutes must be whole numbers, 0 or more." });
    }
    setSavingLoss(true);
    try {
      await lineOutputApi.saveLoss({ date, lineId: Number(lossForm.lineId), styleId: lossForm.styleId ? Number(lossForm.styleId) : null,
        reason: lossForm.reason, lostQty: qty, lostMinutes: minutes, remarks: lossForm.remarks.trim() || undefined });
      setLossForm(f => ({ ...f, lostQty: "", lostMinutes: "", remarks: "" }));
      setMessage({ tone: "ok", text: "Loss recorded." });
      setLosses(await lineOutputApi.getLosses(date, date));
    } catch (err) {
      setMessage({ tone: "error", text: getErrorMessage(err) });
    } finally {
      setSavingLoss(false);
    }
  };

  const removeLoss = async (l: LineLoss) => {
    if (!window.confirm(`Remove this ${LOSS_REASON_LABELS[l.reason] ?? l.reason} loss on ${l.lineCode}?`)) return;
    try {
      await lineOutputApi.removeLoss(l.id);
      setLosses(await lineOutputApi.getLosses(date, date));
    } catch (err) {
      setMessage({ tone: "error", text: getErrorMessage(err) });
    }
  };

  return (
    <PageShell>
      <DashboardHeader
        title="Day-end line output"
        subtitle="Enter each line's finished output, tailors and helpers at the end of the shift. Where no entry is made, the output comes from the recorded production runs."
        meta={
          <>
            <MetaChip>{longDate(date)}{date === today ? " · today" : ""}</MetaChip>
            {!loading && rows.length > 0 && (
              <MetaChip tone={pending === 0 ? "good" : "warn"}>{pending === 0 ? "All lines entered" : `${pending} of ${rows.length} lines not entered`}</MetaChip>
            )}
          </>
        }
        actions={<DayStepper value={date} max={today} onChange={setDate} />}
      />

      <KpiGrid>
        <KpiCard label="Planned" value={fmt(totals.plan)} unit="pcs" icon={<Target />} caption="From the monthly line plan" />
        <KpiCard label="Output" value={fmt(totals.output)} unit="pcs" icon={<Package />} tone={fulfilmentStatus(outputPct)} progress={outputPct ?? undefined}
          caption={outputPct !== null ? `${pct(outputPct)} of plan` : "Nothing planned for this date"} />
        <KpiCard label="Lines entered" value={`${totals.entered}`} unit={`of ${rows.length}`} icon={<ClipboardCheck />}
          tone={rows.length === 0 ? "neutral" : pending === 0 ? "good" : "warn"} progress={rows.length ? (totals.entered / rows.length) * 100 : undefined}
          caption={pending > 0 ? `${pending} still use production runs` : rows.length ? "Every line confirmed" : "No lines for this date"} />
        <KpiCard label="Losses recorded" value={fmt(lostQty)} unit="pcs" icon={<AlertOctagon />} tone={losses.length ? "warn" : "neutral"}
          caption={losses.length ? `${losses.length} entries · ${fmt(lostMin)} minutes lost` : "None recorded"} />
      </KpiGrid>

      {message && <Notice tone={message.tone} onDismiss={() => setMessage(null)}>{message.text}</Notice>}

      {loadError ? (
        <LoadErrorPanel what="the day's output" message={loadError} onRetry={load} />
      ) : (
        <Section
          title="Line output"
          subtitle="Output and tailors are required; efficiency = output × SMV ÷ (tailors × shift minutes)"
          icon={<Factory />}
          badge={rows.length > 0 && <CountBadge>{rows.length} lines</CountBadge>}
          flush
        >
          {loading ? <LoadingRows /> : rows.length === 0 ? (
            <EmptyHint icon={<Factory />} title="Nothing is planned or recorded for this date">Add a line and style below to enter its output.</EmptyHint>
          ) : (
            <TableScroll maxHeight="60vh">
              <table className="w-full border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th className={thClass}>Line</th>
                    <th className={thClass}>Style</th>
                    <th className={cn(thClass, numClass)}>Planned</th>
                    <th className={cn(thClass, numClass)}>From runs</th>
                    <th className={cn(thClass, numClass)}>Output <span className="text-[#9C5B3C]">*</span></th>
                    <th className={cn(thClass, numClass)}>Tailors <span className="text-[#9C5B3C]">*</span></th>
                    <th className={cn(thClass, numClass)}>Helpers</th>
                    <th className={cn(thClass, numClass)}>Eff</th>
                    <th className={thClass}>Remarks</th>
                    <th className={thClass}>Status</th>
                    <th className={cn(thClass, "text-right")}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => {
                    const k = key(r);
                    const d = drafts[k] ?? toDraft(r);
                    const dirty = !r.id || !sameDraft(d, toDraft(r));
                    const short = !!r.plannedQty && d.outputQty !== "" && Number(d.outputQty) < r.plannedQty;
                    return (
                      <tr key={k} className={cn("hover:bg-[#FAF7F2]", r.id && !dirty && "bg-white", !r.id && "bg-[#FFFDF9]")}>
                        <td className={tdClass}>
                          <div className="font-bold">{r.lineCode}</div>
                          <div className="text-[11.5px] text-[#8C7E6E]">{[r.unitCode, r.supervisorName].filter(Boolean).join(" · ") || r.lineName}</div>
                        </td>
                        <td className={cn(tdClass, "font-semibold")}>{r.styleNo}</td>
                        <td className={cn(tdClass, numClass)}>{fmt(r.plannedQty)}</td>
                        <td className={cn(tdClass, numClass, "text-[#8C7E6E]")}>{fmt(r.runsQty)}</td>
                        <td className={cn(tdClass, "py-1.5")}>
                          <input type="number" min={0} aria-label={`Output ${r.lineCode} ${r.styleNo}`}
                            className={cn(cellInput, "w-24 ml-auto block", short && "border-amber-400 bg-amber-50/50")}
                            value={d.outputQty} onChange={e => setDraft(k, { outputQty: e.target.value })} />
                        </td>
                        <td className={cn(tdClass, "py-1.5")}>
                          <input type="number" min={0} aria-label={`Tailors ${r.lineCode} ${r.styleNo}`} className={cn(cellInput, "w-20 ml-auto block")}
                            value={d.tailors} onChange={e => setDraft(k, { tailors: e.target.value })} />
                        </td>
                        <td className={cn(tdClass, "py-1.5")}>
                          <input type="number" min={0} aria-label={`Helpers ${r.lineCode} ${r.styleNo}`} className={cn(cellInput, "w-20 ml-auto block")}
                            value={d.helpers} onChange={e => setDraft(k, { helpers: e.target.value })} />
                        </td>
                        <td className={cn(tdClass, numClass, "font-semibold")}>{pct(r.efficiencyPercent)}</td>
                        <td className={cn(tdClass, "py-1.5")}>
                          <input maxLength={255} aria-label={`Remarks ${r.lineCode} ${r.styleNo}`} className={cn(inputClass, "h-8 w-52")} placeholder="e.g. JO delay, 2 absent"
                            value={d.remarks} onChange={e => setDraft(k, { remarks: e.target.value })} />
                        </td>
                        <td className={tdClass}>
                          {r.id ? (
                            <span title={r.enteredBy ? `Entered by ${r.enteredBy}` : undefined}>
                              <StatusPill tone={dirty ? "warn" : "good"}>{dirty ? "Unsaved changes" : `Entered${r.enteredBy ? ` · ${r.enteredBy}` : ""}`}</StatusPill>
                            </span>
                          ) : (
                            <StatusPill tone="neutral">Not entered</StatusPill>
                          )}
                        </td>
                        <td className={cn(tdClass, "py-1.5")}>
                          <div className="flex items-center justify-end gap-1">
                            {r.id && <IconButton label={`Remove entry ${r.lineCode} ${r.styleNo} (use production runs)`} onClick={() => reset(r)}><RotateCcw /></IconButton>}
                            {dirty ? (
                              <ActionButton size="sm" variant="primary" icon={<Save />} loading={savingKey === k} onClick={() => save(r)} ariaLabel={`Save ${r.lineCode} ${r.styleNo}`}>Save</ActionButton>
                            ) : (
                              <ActionButton size="sm" variant="ghost" icon={<Check />} disabled>Saved</ActionButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          )}
          <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-[#F0EAE0] bg-[#FDFBF8] rounded-b-2xl">
            <span className="text-[12.5px] font-semibold text-[#5C4D3E] mr-1">Add a line</span>
            <select className={cn(inputClass, "min-w-[200px]")} aria-label="Line to add" value={addLine} onChange={e => setAddLine(e.target.value)}>
              <option value="">Choose line…</option>
              {lines.map(l => <option key={l.id} value={l.id}>{l.lineCode} · {l.lineName}</option>)}
            </select>
            <select className={cn(inputClass, "min-w-[160px]")} aria-label="Style to add" value={addStyle} onChange={e => setAddStyle(e.target.value)}>
              <option value="">Choose style…</option>
              {styles.map(s => <option key={s.id} value={s.id}>{s.styleNo}</option>)}
            </select>
            <ActionButton icon={<Plus />} onClick={addRow} disabled={!addLine || !addStyle}>Add</ActionButton>
          </div>
        </Section>
      )}

      <Section
        title="Production losses"
        subtitle="Output lost for reasons outside the line, such as a late JO release or printing and cutting delays"
        icon={<AlertOctagon />}
        badge={losses.length > 0 && <CountBadge tone="warn">{losses.length}</CountBadge>}
        flush
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.3fr_110px_110px_1.6fr_auto] gap-3 items-end px-5 py-4 border-b border-[#F0EAE0]">
          <Field label="Line" required>
            <select className={cn(inputClass, "w-full")} value={lossForm.lineId} onChange={e => setLossForm(f => ({ ...f, lineId: e.target.value }))}>
              <option value="">Choose…</option>
              {lines.map(l => <option key={l.id} value={l.id}>{l.lineCode}</option>)}
            </select>
          </Field>
          <Field label="Style">
            <select className={cn(inputClass, "w-full")} value={lossForm.styleId} onChange={e => setLossForm(f => ({ ...f, styleId: e.target.value }))}>
              <option value="">Optional</option>
              {styles.map(s => <option key={s.id} value={s.id}>{s.styleNo}</option>)}
            </select>
          </Field>
          <Field label="Reason" required>
            <select className={cn(inputClass, "w-full")} value={lossForm.reason} onChange={e => setLossForm(f => ({ ...f, reason: e.target.value }))}>
              {Object.entries(LOSS_REASON_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label="Pieces lost">
            <input type="number" min={0} className={cn(inputClass, "w-full text-right")} value={lossForm.lostQty} onChange={e => setLossForm(f => ({ ...f, lostQty: e.target.value }))} />
          </Field>
          <Field label="Minutes lost">
            <input type="number" min={0} className={cn(inputClass, "w-full text-right")} value={lossForm.lostMinutes} onChange={e => setLossForm(f => ({ ...f, lostMinutes: e.target.value }))} />
          </Field>
          <Field label="Remarks">
            <input maxLength={255} className={cn(inputClass, "w-full")} placeholder="What happened" value={lossForm.remarks} onChange={e => setLossForm(f => ({ ...f, remarks: e.target.value }))} />
          </Field>
          <ActionButton variant="primary" icon={<Plus />} onClick={saveLoss} loading={savingLoss}>Record loss</ActionButton>
        </div>
        {losses.length === 0 ? (
          <EmptyHint title={`No losses recorded for ${longDate(date)}`} />
        ) : (
          <TableScroll maxHeight="40vh">
            <table className="w-full border-collapse">
              <thead className="sticky top-0">
                <tr>
                  <th className={thClass}>Line</th>
                  <th className={thClass}>Style</th>
                  <th className={thClass}>Reason</th>
                  <th className={cn(thClass, numClass)}>Pieces</th>
                  <th className={cn(thClass, numClass)}>Minutes</th>
                  <th className={thClass}>Remarks</th>
                  <th className={thClass}>Recorded by</th>
                  <th className={cn(thClass, "w-10")} aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {losses.map(l => (
                  <tr key={l.id} className="group hover:bg-[#FAF7F2]">
                    <td className={cn(tdClass, "font-bold")}>{l.lineCode}</td>
                    <td className={tdClass}>{l.styleNo ?? "—"}</td>
                    <td className={tdClass}><StatusPill tone="warn">{LOSS_REASON_LABELS[l.reason] ?? l.reason}</StatusPill></td>
                    <td className={cn(tdClass, numClass, "font-semibold")}>{fmt(l.lostQty)}</td>
                    <td className={cn(tdClass, numClass)}>{fmt(l.lostMinutes)}</td>
                    <td className={cn(tdClass, "max-w-[280px] truncate")} title={l.remarks ?? ""}>{l.remarks || <span className="text-[#B5A897]">—</span>}</td>
                    <td className={cn(tdClass, "text-[#8C7E6E]")}>{l.enteredBy ?? "—"}</td>
                    <td className={cn(tdClass, "py-1")}>
                      <IconButton label={`Remove loss on ${l.lineCode}`} tone="danger" onClick={() => removeLoss(l)}><Trash2 /></IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Section>
    </PageShell>
  );
}
