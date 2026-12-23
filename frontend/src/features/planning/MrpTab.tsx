import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, Download, FileSpreadsheet, Layers, Package, Trash2, Upload, Users } from "lucide-react";
import { Modal } from "../../components/ui/Modal";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { getErrorMessage } from "../../lib/api";
import { exportToExcel } from "../../utils/excel";
import { useSubmitGuard } from "../../utils/useSubmitGuard";
import { cn } from "../../utils/cn";
import { planningApi, type MrpImportResult, type MrpLine, type PlanningMonth } from "./api";
import { readMrpFile, type ParsedMrp } from "./mrpParsing";
import {
  ActionButton, CountBadge, EmptyHint, FilterSelect, IconButton, KpiCard, KpiGrid, LoadingRows, Notice, SearchBox, Section, TableScroll, ToolbarDivider,
} from "./ui";
import { fmt, numClass, pct, tdClass, thClass } from "./format";

export function MrpTab({ month, canPlan, onChanged }: { month: PlanningMonth; canPlan: boolean; onChanged: () => void }) {
  const [rows, setRows] = useState<MrpLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unit, setUnit] = useState("");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<(ParsedMrp & { sheetName: string; fileName: string }) | null>(null);
  const [selectedUnits, setSelectedUnits] = useState<string[]>([]);
  const [result, setResult] = useState<MrpImportResult | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const importing = useSubmitGuard();

  const load = async () => {
    setLoadError(null);
    try {
      setRows(await planningApi.getMrp(month.id));
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [month.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const units = useMemo(() => [...new Set(rows.map(r => r.unitCode || ""))].sort(), [rows]);
  const q = search.trim().toLowerCase();
  const shown = rows.filter(r => (!unit || r.unitCode === unit) &&
    (!q || r.styleNo.toLowerCase().includes(q) || (r.vertical ?? "").toLowerCase().includes(q) || (r.prodGroup ?? "").toLowerCase().includes(q)));
  const totals = shown.reduce((t, r) => ({ perDay: t.perDay + r.perDayAllocation, month: t.month + r.monthAllocation, mp: t.mp + (r.manpower ?? 0), critical: t.critical + (r.criticalQty ?? 0) }),
    { perDay: 0, month: 0, mp: 0, critical: 0 });

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setActionError(null);
    setResult(null);
    try {
      const parsed = await readMrpFile(file);
      setPreview({ ...parsed, fileName: file.name });
      setSelectedUnits(parsed.units);
    } catch (err) {
      setActionError(`Could not read the file: ${getErrorMessage(err)}`);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const confirmImport = () => importing.run(async () => {
    if (!preview) return;
    const res = await planningApi.importMrp(month.id, preview.rows.filter(r => selectedUnits.includes(r.unitCode ?? "")));
    setResult(res);
    setPreview(null);
    await load();
    onChanged();
  });

  const remove = async (r: MrpLine) => {
    if (!window.confirm(`Remove style ${r.styleNo}${r.unitCode ? ` (${r.unitCode})` : ""} from the ${month.code} MRP? Its line plan is kept.`)) return;
    try {
      await planningApi.deleteMrpLine(month.id, r.id);
      await load();
      onChanged();
    } catch (err) {
      setActionError(getErrorMessage(err));
    }
  };

  const exportRows = () => exportToExcel(shown.map(r => ({
    Unit: r.unitCode, Style: r.styleNo, Vertical: r.vertical, "Prod Group": r.prodGroup, "Changed Capacity": r.changedCapacity,
    SMV: r.smv, AM: r.availableMinutes, "Eff %": r.efficiencyPercent, MP: r.manpower, Critical: r.criticalQty,
    "Day Plan/4 Week": r.dayPlan4Week, "Day Plan/5 Week": r.dayPlan5Week, "Per Day Used": r.perDayAllocation,
    [`Allocation (${month.plannedDays} days)`]: r.monthAllocation, Indicator: r.indicator,
  })), `MRP_${month.code}`);

  if (loadError) return <LoadErrorPanel what="the MRP" message={loadError} onRetry={load} />;
  const selectedCount = preview ? preview.rows.filter(r => selectedUnits.includes(r.unitCode ?? "")).length : 0;
  const importButton = canPlan && <ActionButton variant="primary" icon={<Upload />} onClick={() => fileRef.current?.click()}>Import MRP sheet</ActionButton>;

  return (
    <div className="space-y-5">
      <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={e => pickFile(e.target.files?.[0])} />
      <KpiGrid>
        <KpiCard label="Styles" value={fmt(shown.length)} icon={<Layers />} caption={unit ? `Unit ${unit}` : `${units.filter(Boolean).length || 1} unit${units.length > 1 ? "s" : ""}`} />
        <KpiCard label="Pieces per day" value={fmt(totals.perDay)} icon={<Package />} caption="Day Plan / 5 weeks (else 4 weeks)" />
        <KpiCard label="Month allocation" value={fmt(totals.month)} unit="pcs" icon={<ClipboardList />} caption={`Pieces per day × ${month.plannedDays} planned days`} />
        <KpiCard label="Manpower (MRP)" value={fmt(totals.mp)} icon={<Users />} caption={`Critical quantity ${fmt(totals.critical)}`} />
      </KpiGrid>

      {actionError && <Notice tone="error" onDismiss={() => setActionError(null)}>{actionError}</Notice>}
      {result && (
        <Notice tone="ok" title={`Imported ${result.imported} MRP rows for ${result.units.map(u => u || "no unit").join(", ")}`} onDismiss={() => setResult(null)}>
          {result.replaced > 0 && <>Replaced {result.replaced} earlier rows of these units. </>}
          {result.createdStyles.length > 0 && <>New styles added to the style master: <b>{result.createdStyles.join(", ")}</b>. Add their buyer and bulletin later.</>}
        </Notice>
      )}

      <Section
        title="MRP lines"
        subtitle={`Demand from PPC for ${month.code}; the allocation drives the line plan and fulfilment`}
        badge={<CountBadge>{shown.length}</CountBadge>}
        flush
        actions={rows.length > 0 && (
          <>
            <FilterSelect label="Unit" value={unit} onChange={setUnit} options={[{ value: "", label: "All units" }, ...units.map(u => ({ value: u, label: u || "No unit" }))]} />
            <SearchBox value={search} onChange={setSearch} placeholder="Search style, vertical, group" />
            <ToolbarDivider />
            <ActionButton icon={<Download />} onClick={exportRows} disabled={!shown.length}>Export</ActionButton>
            {importButton}
          </>
        )}
      >
        {loading ? <LoadingRows label="Loading MRP…" /> : rows.length === 0 ? (
          <EmptyHint icon={<FileSpreadsheet />} title={`No MRP for ${month.code} yet`} action={importButton}>
            {canPlan
              ? "Import the PPC Excel as it is. The columns are found by name: Unit, Style, Vertical, Prod Group, Changed Capacity, SMV, AM, Eff, MP, Critical, Day Plan/4 Week, Day Plan/5 Week."
              : "An IE or production manager imports it."}
          </EmptyHint>
        ) : shown.length === 0 ? (
          <EmptyHint title="No styles match the filter" />
        ) : (
          <TableScroll>
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className={thClass}>Unit</th>
                  <th className={thClass}>Style</th>
                  <th className={thClass}>Vertical</th>
                  <th className={thClass}>Group</th>
                  <th className={cn(thClass, numClass)}>Capacity</th>
                  <th className={cn(thClass, numClass)}>SMV</th>
                  <th className={cn(thClass, numClass)}>Eff</th>
                  <th className={cn(thClass, numClass)}>MP</th>
                  <th className={cn(thClass, numClass)}>Critical</th>
                  <th className={cn(thClass, numClass)}>Day plan 4W</th>
                  <th className={cn(thClass, numClass)}>Day plan 5W</th>
                  <th className={cn(thClass, numClass)}>Allocation</th>
                  <th className={thClass}>Indicator</th>
                  {canPlan && <th className={cn(thClass, "w-10")} aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.id} className="group hover:bg-[#FAF7F2]">
                    <td className={cn(tdClass, "text-[#8C7E6E]")}>{r.unitCode || "—"}</td>
                    <td className={cn(tdClass, "font-semibold")}>{r.styleNo}</td>
                    <td className={tdClass}>{r.vertical || "—"}</td>
                    <td className={cn(tdClass, "text-[#8C7E6E]")}>{r.prodGroup || "—"}</td>
                    <td className={cn(tdClass, numClass)}>{fmt(r.changedCapacity)}</td>
                    <td className={cn(tdClass, numClass)}>{fmt(r.smv, 2)}</td>
                    <td className={cn(tdClass, numClass)}>{pct(r.efficiencyPercent)}</td>
                    <td className={cn(tdClass, numClass)}>{fmt(r.manpower)}</td>
                    <td className={cn(tdClass, numClass)}>{fmt(r.criticalQty)}</td>
                    <td className={cn(tdClass, numClass, "text-[#8C7E6E]")}>{fmt(r.dayPlan4Week)}</td>
                    <td className={cn(tdClass, numClass, "font-semibold")}>{fmt(r.dayPlan5Week)}</td>
                    <td className={cn(tdClass, numClass, "font-bold")}>{fmt(r.monthAllocation)}</td>
                    <td className={cn(tdClass, "max-w-[240px] truncate text-[#5C4D3E]")} title={r.indicator ?? ""}>{r.indicator || <span className="text-[#B5A897]">—</span>}</td>
                    {canPlan && (
                      <td className={cn(tdClass, "py-1")}>
                        <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          <IconButton label={`Remove ${r.styleNo}`} tone="danger" onClick={() => remove(r)}><Trash2 /></IconButton>
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0">
                <tr className="bg-[#FAF7F2]">
                  <td className={cn(tdClass, "font-bold bg-[#FAF7F2]")} colSpan={7}>Total · {shown.length} styles</td>
                  <td className={cn(tdClass, numClass, "font-bold bg-[#FAF7F2]")}>{fmt(totals.mp)}</td>
                  <td className={cn(tdClass, numClass, "font-bold bg-[#FAF7F2]")}>{fmt(totals.critical)}</td>
                  <td className={cn(tdClass, "bg-[#FAF7F2]")} />
                  <td className={cn(tdClass, numClass, "font-bold bg-[#FAF7F2]")}>{fmt(totals.perDay)}</td>
                  <td className={cn(tdClass, numClass, "font-bold bg-[#FAF7F2]")}>{fmt(totals.month)}</td>
                  <td className={cn(tdClass, "bg-[#FAF7F2]")} colSpan={canPlan ? 2 : 1} />
                </tr>
              </tfoot>
            </table>
          </TableScroll>
        )}
      </Section>

      <Modal isOpen={!!preview} onClose={() => setPreview(null)} title="Import MRP sheet" subtitle={preview ? `${preview.fileName} · sheet "${preview.sheetName}"` : undefined} maxWidth="max-w-2xl">
        {preview && (
          <div className="space-y-4">
            {preview.errors.length > 0 ? (
              <Notice tone="error" title="Fix these rows in the file first. Nothing has been imported.">
                <ul className="list-disc ml-4 mt-1 space-y-0.5">{preview.errors.slice(0, 12).map(e => <li key={e}>{e}</li>)}</ul>
                {preview.errors.length > 12 && <div className="mt-1">…and {preview.errors.length - 12} more</div>}
              </Notice>
            ) : preview.rows.length > 0 && (
              <>
                <p className="text-[13px] text-[#3F342A]">
                  Found <b>{preview.rows.length}</b> styles (header on row {preview.headerRow}). Choose the units to import; each chosen unit's existing {month.code} MRP is replaced.
                </p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {preview.units.map(u => {
                    const unitRows = preview.rows.filter(r => (r.unitCode ?? "") === u);
                    const perDay = unitRows.reduce((s, r) => s + (r.dayPlan5Week || r.dayPlan4Week || 0), 0);
                    const checked = selectedUnits.includes(u);
                    return (
                      <label key={u} className={cn("flex items-center gap-3 px-4 py-3 rounded-xl border cursor-pointer transition-colors",
                        checked ? "border-[#9C5B3C] bg-[#FBF5EF]" : "border-[#E6DDCE] hover:bg-[#FAF7F2]")}>
                        <input type="checkbox" className="accent-[#9C5B3C] w-4 h-4" checked={checked}
                          onChange={e => setSelectedUnits(s => (e.target.checked ? [...s, u] : s.filter(x => x !== u)))} />
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13.5px] font-bold text-[#221912]">{u || "No unit"}</span>
                          <span className="block text-[12px] text-[#8C7E6E] tabular-nums">{unitRows.length} styles · {fmt(perDay)} pcs/day</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <Notice>Styles that aren't in the style master yet are added automatically and listed after the import.</Notice>
              </>
            )}
            {importing.error && <Notice tone="error">{importing.error}</Notice>}
            <div className="flex justify-end gap-2 pt-2 border-t border-[#F0EAE0]">
              <ActionButton variant="ghost" onClick={() => setPreview(null)}>Cancel</ActionButton>
              <ActionButton variant="primary" icon={<Upload />} onClick={confirmImport} loading={importing.saving} disabled={preview.errors.length > 0 || selectedCount === 0}>
                Import {selectedCount} styles
              </ActionButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
