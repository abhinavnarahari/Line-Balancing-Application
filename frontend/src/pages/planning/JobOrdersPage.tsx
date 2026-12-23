import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Download, Edit2, FileStack, Plus, Trash2, Upload, X } from "lucide-react";
import { Modal } from "../../components/ui/Modal";
import { ExcelImportDialog } from "../../components/ui/ExcelImportDialog";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { getErrorMessage } from "../../lib/api";
import { useCanPlan } from "../../features/auth/AuthContext";
import { exportToExcel, readFromExcel, type ImportTemplate } from "../../utils/excel";
import { excelDateToIso, RowErrors } from "../../utils/importParsing";
import { useSubmitGuard } from "../../utils/useSubmitGuard";
import { toLocalDateString } from "../../utils/date";
import { cn } from "../../utils/cn";
import { stylesApi, type Style } from "../../features/styles/api";
import { JO_STATUS_LABELS, planningApi, type JobOrder, type JobOrderRequest } from "../../features/planning/api";
import { cellNumber } from "../../features/planning/mrpParsing";
import {
  ActionButton, CountBadge, DashboardHeader, EmptyHint, Field, FilterSelect, FormSection, IconButton, LoadingRows, MetaChip, Notice, PageShell, SearchBox, Section, TableScroll,
} from "../../features/planning/ui";
import { fmt, inputClass, longDate, numClass, tdClass, thClass } from "../../features/planning/format";

const JOB_ORDERS_TEMPLATE: ImportTemplate = {
  name: "Job Orders",
  columns: [
    { header: "JO Number", required: true, aliases: ["JO", "JO No"], description: "Unique job order number", example: "JO-260145" },
    { header: "Style", required: true, aliases: ["Style No"], description: "Style number (must be in the style master)", example: "1535" },
    { header: "Quantity", required: true, aliases: ["Qty", "Target Qty"], description: "Pieces in the JO", example: 2400 },
    { header: "Release Date", aliases: ["Released"], description: "Date the JO was released (DD-MM-YYYY)", example: "12-12-2026" },
    { header: "Order No", aliases: ["Production Order"], description: "Production order it belongs to (optional)", example: "PO-2026-001" },
    { header: "Unit", description: "Production unit", example: "U12B" },
    { header: "Plant", description: "Plant", example: "Hassan" },
    { header: "Material", description: "Material / fabric", example: "Cotton jersey" },
    { header: "Order Type", description: "e.g. Bulk, Sample", example: "Bulk" },
    { header: "Status", description: "Released, Cut, Printed, In supermarket, Issued to line or Completed (blank = Released)", example: "Released" },
    { header: "Remarks", description: "Anything else", example: "" },
  ],
};

/* One colour per stage of the material flow, light to dark as the JO moves towards the line */
const STAGE: Record<string, { dot: string; pill: string }> = {
  RELEASED: { dot: "bg-sky-500", pill: "bg-sky-50! text-sky-800! border-sky-200!" },
  CUT: { dot: "bg-violet-500", pill: "bg-violet-50! text-violet-800! border-violet-200!" },
  PRINTED: { dot: "bg-indigo-500", pill: "bg-indigo-50! text-indigo-800! border-indigo-200!" },
  IN_SUPERMARKET: { dot: "bg-amber-500", pill: "bg-amber-50! text-amber-800! border-amber-200!" },
  ISSUED_TO_LINE: { dot: "bg-emerald-500", pill: "bg-emerald-50! text-emerald-800! border-emerald-200!" },
  COMPLETED: { dot: "bg-[#B5A897]", pill: "bg-[#F4F1EC]! text-[#6B5E50]! border-[#E6DDCE]!" },
};

const blank: JobOrderRequest = { joNumber: "", styleNo: "", quantity: 0, releaseDate: toLocalDateString(), status: "RELEASED" };

export function JobOrdersPage() {
  const canPlan = useCanPlan();
  const [list, setList] = useState<JobOrder[]>([]);
  const [styles, setStyles] = useState<Style[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<JobOrder | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [form, setForm] = useState<JobOrderRequest>(blank);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; title: string; text?: string } | null>(null);
  const submit = useSubmitGuard();

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setList(await planningApi.getJobOrders());
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); stylesApi.getStyles().then(setStyles).catch(() => setStyles([])); }, []);

  const shown = useMemo(() => list.filter(j => (!status || j.status === status) &&
    (!search || [j.joNumber, j.styleNo, j.orderNo, j.unitCode, j.material].some(v => (v ?? "").toLowerCase().includes(search.toLowerCase())))), [list, status, search]);
  const byStatus = useMemo(() => {
    const m: Record<string, { count: number; qty: number }> = {};
    list.forEach(j => { m[j.status] = { count: (m[j.status]?.count ?? 0) + 1, qty: (m[j.status]?.qty ?? 0) + j.quantity }; });
    return m;
  }, [list]);
  const totalQty = list.reduce((s, j) => s + j.quantity, 0);
  const openQty = list.filter(j => j.status !== "COMPLETED").reduce((s, j) => s + j.quantity, 0);

  const openForm = (j: JobOrder | null) => {
    setEditing(j);
    setForm(j ? {
      joNumber: j.joNumber, styleNo: j.styleNo, orderNo: j.orderNo ?? "", unitCode: j.unitCode ?? "", plant: j.plant ?? "",
      material: j.material ?? "", orderType: j.orderType ?? "", quantity: j.quantity, releaseDate: j.releaseDate ?? "", status: j.status, remarks: j.remarks ?? "",
    } : blank);
    setFormOpen(true);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    submit.run(async () => {
      const body = { ...form, releaseDate: form.releaseDate || null };
      if (editing) await planningApi.updateJobOrder(editing.id, body);
      else await planningApi.createJobOrder(body);
      setFormOpen(false);
      setMessage({ tone: "ok", title: editing ? `${form.joNumber} saved` : `${form.joNumber} created` });
      await load();
    });
  };

  const changeStatus = async (j: JobOrder, next: string) => {
    try {
      await planningApi.updateJobOrderStatus(j.id, next);
      await load();
    } catch (err) {
      setMessage({ tone: "error", title: `Couldn't change the status of ${j.joNumber}`, text: getErrorMessage(err) });
    }
  };

  const remove = async (j: JobOrder) => {
    if (!window.confirm(`Delete job order ${j.joNumber}?`)) return;
    try {
      await planningApi.deleteJobOrder(j.id);
      await load();
    } catch (err) {
      setMessage({ tone: "error", title: `Couldn't delete ${j.joNumber}`, text: getErrorMessage(err) });
    }
  };

  const handleImport = async (file: File) => {
    setMessage(null);
    let raw: Record<string, unknown>[];
    try {
      raw = await readFromExcel<Record<string, unknown>>(file);
    } catch (err) {
      setMessage({ tone: "error", title: "Could not read the file", text: getErrorMessage(err) });
      return;
    }
    if (raw.length === 0) return setMessage({ tone: "error", title: "The file has no data rows" });
    const col = (r: Record<string, unknown>, header: string) => {
      const c = JOB_ORDERS_TEMPLATE.columns.find(x => x.header === header)!;
      const names = [c.header, ...(c.aliases ?? [])].map(n => n.toLowerCase());
      const k = Object.keys(r).find(x => names.includes(x.trim().toLowerCase()));
      return k ? r[k] : undefined;
    };
    const str = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());
    const errors = new RowErrors();
    const rows: JobOrderRequest[] = raw.map((r, i) => {
      const jo = str(col(r, "JO Number"));
      const style = str(col(r, "Style"));
      const qty = cellNumber(col(r, "Quantity"));
      const rel = col(r, "Release Date");
      const relIso = excelDateToIso(rel);
      if (!jo) errors.add(i, "JO Number is missing");
      if (!style) errors.add(i, "Style is missing");
      if (qty === null || isNaN(qty) || !Number.isInteger(qty) || qty < 1) errors.add(i, "Quantity must be a whole number of at least 1");
      if (str(rel) && !relIso) errors.add(i, "Release Date is not a date");
      return {
        rowNumber: i + 2, joNumber: jo, styleNo: style, quantity: qty ?? 0, releaseDate: relIso,
        orderNo: str(col(r, "Order No")) || undefined, unitCode: str(col(r, "Unit")) || undefined, plant: str(col(r, "Plant")) || undefined,
        material: str(col(r, "Material")) || undefined, orderType: str(col(r, "Order Type")) || undefined,
        status: str(col(r, "Status")) || undefined, remarks: str(col(r, "Remarks")) || undefined,
      };
    });
    if (!errors.ok) return setMessage({ tone: "error", title: "Nothing was imported. Fix these rows first:", text: errors.summary() });
    try {
      const res = await planningApi.importJobOrders(rows);
      setMessage({ tone: "ok", title: `Imported job orders: ${res.created} new, ${res.updated} updated` });
      await load();
    } catch (err) {
      setMessage({ tone: "error", title: "Import failed", text: getErrorMessage(err) });
    }
  };

  const exportRows = () => exportToExcel(shown.map(j => ({
    "JO Number": j.joNumber, Style: j.styleNo, Quantity: j.quantity, "Release Date": j.releaseDate ?? "", "Order No": j.orderNo ?? "",
    Unit: j.unitCode ?? "", Plant: j.plant ?? "", Material: j.material ?? "", "Order Type": j.orderType ?? "",
    Status: JO_STATUS_LABELS[j.status] ?? j.status, Remarks: j.remarks ?? "",
  })), `Job_Orders_${toLocalDateString()}`);

  const set = (patch: Partial<JobOrderRequest>) => setForm(f => ({ ...f, ...patch }));
  const full = cn(inputClass, "w-full");

  return (
    <PageShell>
      <DashboardHeader
        title="Job orders"
        subtitle="Job orders released to production and where their material is: cut, printed, in the supermarket or issued to the line."
        meta={!loading && list.length > 0 && (
          <>
            <MetaChip>{fmt(list.length)} job orders</MetaChip>
            <MetaChip>{fmt(totalQty)} pcs in all</MetaChip>
            <MetaChip tone="info">{fmt(openQty)} pcs still open</MetaChip>
          </>
        )}
        actions={
          <>
            {canPlan && <ActionButton icon={<Upload />} onClick={() => setImportOpen(true)}>Import</ActionButton>}
            <ActionButton icon={<Download />} onClick={exportRows} disabled={!shown.length}>Export</ActionButton>
            {canPlan && <ActionButton variant="primary" icon={<Plus />} onClick={() => openForm(null)}>New job order</ActionButton>}
          </>
        }
      />

      {/* Material pipeline: one card per stage, click to filter */}
      <nav aria-label="Job order stages" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2 bg-white rounded-2xl border border-[#E6DDCE] p-2 shadow-[0_1px_2px_rgba(34,25,18,0.04)]">
        {Object.entries(JO_STATUS_LABELS).map(([s, label], i, all) => {
          const active = status === s;
          const n = byStatus[s]?.count ?? 0;
          return (
            <div key={s} className="relative flex items-stretch">
              <button type="button" aria-pressed={active} onClick={() => setStatus(x => (x === s ? "" : s))}
                className={cn("flex-1 text-left rounded-xl px-4 py-3 transition-colors cursor-pointer min-w-0",
                  active ? "bg-[#FBF5EF] ring-1 ring-[#EBD9C8]" : "hover:bg-[#FAF7F2]")}>
                <span className="flex items-center gap-2 text-[12px] font-semibold text-[#8C7E6E]">
                  <span className={cn("w-2 h-2 rounded-full", STAGE[s]?.dot)} />
                  <span className="truncate">{label}</span>
                </span>
                <span className={cn("block mt-1.5 text-[22px] leading-none font-bold tabular-nums", n ? "text-[#221912]" : "text-[#C9BCAB]")}>{fmt(n)}</span>
                <span className="block mt-1 text-[12px] text-[#8C7E6E] tabular-nums">{fmt(byStatus[s]?.qty ?? 0)} pcs</span>
              </button>
              {i < all.length - 1 && <ChevronRight className="hidden xl:block absolute -right-[11px] top-1/2 -translate-y-1/2 w-4 h-4 text-[#D6C7B3] z-10" aria-hidden />}
            </div>
          );
        })}
      </nav>

      {message && (
        <Notice tone={message.tone} title={message.title} onDismiss={() => setMessage(null)}>
          {message.text && <span className="whitespace-pre-line">{message.text}</span>}
        </Notice>
      )}

      {loadError ? (
        <LoadErrorPanel what="the job orders" message={loadError} onRetry={load} />
      ) : (
        <Section
          title="All job orders"
          subtitle={status ? `Showing ${JO_STATUS_LABELS[status]} only` : "Newest first; change a status straight from the table"}
          badge={<CountBadge>{shown.length}</CountBadge>}
          flush
          actions={
            <>
              <SearchBox value={search} onChange={setSearch} placeholder="Search JO, style, order, unit, material" width={280} />
              <FilterSelect label="Status" value={status} onChange={setStatus}
                options={[{ value: "", label: "All" }, ...Object.entries(JO_STATUS_LABELS).map(([v, l]) => ({ value: v, label: l }))]} />
              {(status || search) && <ActionButton variant="ghost" icon={<X />} onClick={() => { setStatus(""); setSearch(""); }}>Clear</ActionButton>}
            </>
          }
        >
          {loading ? <LoadingRows label="Loading job orders…" /> : shown.length === 0 ? (
            <EmptyHint icon={<FileStack />} title={list.length === 0 ? "No job orders yet" : "No job orders match the filter"}
              action={list.length === 0 && canPlan ? <ActionButton variant="primary" icon={<Plus />} onClick={() => openForm(null)}>New job order</ActionButton> : undefined}>
              {list.length === 0 ? "Add one, or import them from the SAP/JDE export in Excel." : undefined}
            </EmptyHint>
          ) : (
            <TableScroll>
              <table className="w-full border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th className={thClass}>JO number</th>
                    <th className={thClass}>Style</th>
                    <th className={cn(thClass, numClass)}>Quantity</th>
                    <th className={thClass}>Released</th>
                    <th className={thClass}>Order</th>
                    <th className={thClass}>Unit</th>
                    <th className={thClass}>Plant</th>
                    <th className={thClass}>Material</th>
                    <th className={thClass}>Type</th>
                    <th className={thClass}>Status</th>
                    <th className={thClass}>Remarks</th>
                    {canPlan && <th className={cn(thClass, "w-20")} aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {shown.map(j => (
                    <tr key={j.id} className="group hover:bg-[#FAF7F2]">
                      <td className={cn(tdClass, "font-bold")}>{j.joNumber}</td>
                      <td className={cn(tdClass, "font-semibold")}>{j.styleNo}</td>
                      <td className={cn(tdClass, numClass, "font-semibold")}>{fmt(j.quantity)}</td>
                      <td className={tdClass}>{j.releaseDate ? longDate(j.releaseDate) : "—"}</td>
                      <td className={cn(tdClass, "text-[#5C4D3E]")}>{j.orderNo ?? "—"}</td>
                      <td className={cn(tdClass, "text-[#8C7E6E]")}>{j.unitCode ?? "—"}</td>
                      <td className={cn(tdClass, "text-[#8C7E6E]")}>{j.plant ?? "—"}</td>
                      <td className={cn(tdClass, "max-w-[180px] truncate")} title={j.material ?? ""}>{j.material ?? "—"}</td>
                      <td className={cn(tdClass, "text-[#8C7E6E]")}>{j.orderType ?? "—"}</td>
                      <td className={cn(tdClass, "py-1.5")}>
                        {canPlan ? (
                          <select aria-label={`Status of ${j.joNumber}`}
                            className={cn("h-7 pl-3 rounded-full! border text-[12px] font-semibold", STAGE[j.status]?.pill)}
                            value={j.status} onChange={e => changeStatus(j, e.target.value)}>
                            {Object.entries(JO_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                        ) : (
                          <span className={cn("inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border text-[12px] font-semibold", STAGE[j.status]?.pill)}>
                            <span className={cn("w-1.5 h-1.5 rounded-full", STAGE[j.status]?.dot)} />{JO_STATUS_LABELS[j.status] ?? j.status}
                          </span>
                        )}
                      </td>
                      <td className={cn(tdClass, "max-w-[200px] truncate text-[#5C4D3E]")} title={j.remarks ?? ""}>{j.remarks || <span className="text-[#B5A897]">—</span>}</td>
                      {canPlan && (
                        <td className={cn(tdClass, "py-1")}>
                          <div className="flex items-center justify-end gap-0.5 opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                            <IconButton label={`Edit ${j.joNumber}`} onClick={() => openForm(j)}><Edit2 /></IconButton>
                            <IconButton label={`Delete ${j.joNumber}`} tone="danger" onClick={() => remove(j)}><Trash2 /></IconButton>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
        </Section>
      )}

      {canPlan && (
        <ExcelImportDialog isOpen={importOpen} onClose={() => setImportOpen(false)} title="Import job orders" template={JOB_ORDERS_TEMPLATE} onImport={handleImport} />
      )}

      <Modal isOpen={formOpen} onClose={() => setFormOpen(false)} title={editing ? `Edit ${editing.joNumber}` : "New job order"}
        subtitle={editing ? undefined : "Released to production; move it through the stages as material is prepared"} maxWidth="max-w-2xl">
        <form onSubmit={save} className="space-y-6">
          <FormSection title="Job order">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="JO number" required>
                <input required maxLength={50} className={full} value={form.joNumber} onChange={e => set({ joNumber: e.target.value })} placeholder="e.g. JO-260145" />
              </Field>
              <Field label="Style" required>
                <select required className={full} value={form.styleNo} onChange={e => set({ styleNo: e.target.value })}>
                  <option value="">Choose…</option>
                  {styles.map(s => <option key={s.id} value={s.styleNo}>{s.styleNo}</option>)}
                </select>
              </Field>
              <Field label="Quantity" required>
                <input required type="number" min={1} className={cn(full, "text-right")} value={form.quantity || ""} onChange={e => set({ quantity: Number(e.target.value) })} />
              </Field>
              <Field label="Release date">
                <input type="date" className={full} value={form.releaseDate ?? ""} onChange={e => set({ releaseDate: e.target.value })} />
              </Field>
              <Field label="Production order">
                <input maxLength={50} className={full} value={form.orderNo ?? ""} placeholder="Optional" onChange={e => set({ orderNo: e.target.value })} />
              </Field>
              <Field label="Status">
                <select className={full} value={form.status} onChange={e => set({ status: e.target.value })}>
                  {Object.entries(JO_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
            </div>
          </FormSection>
          <FormSection title="Where and what">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Unit"><input maxLength={30} className={full} value={form.unitCode ?? ""} placeholder="e.g. U12B" onChange={e => set({ unitCode: e.target.value })} /></Field>
              <Field label="Plant"><input maxLength={50} className={full} value={form.plant ?? ""} onChange={e => set({ plant: e.target.value })} /></Field>
              <Field label="Order type"><input maxLength={50} className={full} value={form.orderType ?? ""} placeholder="e.g. Bulk" onChange={e => set({ orderType: e.target.value })} /></Field>
              <Field label="Material" className="sm:col-span-3"><input maxLength={100} className={full} value={form.material ?? ""} onChange={e => set({ material: e.target.value })} /></Field>
              <Field label="Remarks" className="sm:col-span-3"><input maxLength={255} className={full} value={form.remarks ?? ""} onChange={e => set({ remarks: e.target.value })} /></Field>
            </div>
          </FormSection>
          {submit.error && <Notice tone="error">{submit.error}</Notice>}
          <div className="flex justify-end gap-2 pt-4 border-t border-[#F0EAE0]">
            <ActionButton variant="ghost" onClick={() => setFormOpen(false)}>Cancel</ActionButton>
            <ActionButton type="submit" variant="primary" loading={submit.saving}>{editing ? "Save changes" : "Create job order"}</ActionButton>
          </div>
        </form>
      </Modal>
    </PageShell>
  );
}
