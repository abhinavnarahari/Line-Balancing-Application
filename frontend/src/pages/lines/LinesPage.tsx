import { useState, useEffect, useMemo } from "react";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { Plus, Users, Cpu, Gauge, AlertTriangle, Building } from "lucide-react";
import { motion } from "framer-motion";
import { PageHeader, RecentActivityLog } from "../../components/ui/PremiumUI";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { linesApi, type SewingLine, type LineType, type OperationalStatus } from "../../features/lines/api";
import { LineList } from "../../features/lines/LineList";
import { LineForm } from "../../features/lines/LineForm";
import { LineDetailModal } from "../../features/lines/LineDetailModal";
import { exportToExcel, readFromExcel } from "../../utils/excel";
import { LINES_TEMPLATE } from "../../utils/importTemplates";
import { notifyMasterDataUpdated } from "../../utils/masterDataEvents";
import { toLocalDateString } from "../../utils/date";
import { getErrorMessage } from "../../lib/api";
import { RowErrors } from "../../utils/importParsing";

export function LinesPage() {
  const [lines, setLines] = useState<SewingLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLine, setEditingLine] = useState<SewingLine | null>(null);
  const [inspectingLine, setInspectingLine] = useState<SewingLine | null>(null);
  const [suggestedLineCode, setSuggestedLineCode] = useState("LINE-01");
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string | number; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await linesApi.getLines();
      setLines(data);
    } catch (err) {
      console.error("Failed to load sewing lines:", err);
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Executive KPI summary stats
  const kpiStats = useMemo(() => {
    const totalLines = lines.length;
    const activeLines = lines.filter((l) => l.operationalStatus === "ACTIVE" || (l.active && l.operationalStatus !== "IDLE")).length;
    const changeoverLines = lines.filter((l) => l.operationalStatus === "CHANGEOVER").length;
    const totalWorkstations = lines.reduce((sum, l) => sum + (l.workstationCount || 0), 0);
    const totalOps = lines.reduce((sum, l) => sum + (l.operatorCount || 0), 0);
    const totalHelpers = lines.reduce((sum, l) => sum + (l.helperCount || 0), 0);
    const totalMachines = lines.reduce((sum, l) => sum + (l.machineCount || 0), 0);
    const totalCapacity = lines.reduce((sum, l) => sum + (l.capacityPerDay || 0), 0);

    return {
      totalLines,
      activeLines,
      changeoverLines,
      totalWorkstations,
      totalOps,
      totalHelpers,
      totalManpower: totalOps + totalHelpers,
      totalMachines,
      totalCapacity,
    };
  }, [lines]);

  const handleOpenCreate = async () => {
    setEditingLine(null);
    try {
      const nextCode = await linesApi.getNextLineCode();
      setSuggestedLineCode(nextCode);
    } catch {
      setSuggestedLineCode(`LINE-0${lines.length + 1}`);
    }
    setIsModalOpen(true);
  };

  const handleOpenEdit = (line: SewingLine) => {
    setEditingLine(line);
    setIsModalOpen(true);
  };

  const handleFormSubmit = async (data: Omit<SewingLine, "id" | "createdAt" | "updatedAt">) => {
    try {
      if (editingLine) {
        await linesApi.updateLine(editingLine.id, data);
      } else {
        await linesApi.createLine(data);
      }
      notifyMasterDataUpdated("line");
      setIsModalOpen(false);
      loadData();
    } catch (err) {
      console.error("Failed to save sewing line:", err);
      throw err; // shown inside the form (useSubmitGuard)
    }
  };

  const handleToggleActive = async (id: string | number) => {
    try {
      await linesApi.toggleStatus(id);
      notifyMasterDataUpdated("line");
      loadData();
    } catch (err) {
      console.error("Failed to toggle line status:", err);
      alert(getErrorMessage(err, "Failed to change the line status."));
    }
  };

  const handleDeletePrompt = (id: string | number, name: string) => {
    setDeleteConfirm({ id, name });
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm) return;
    setIsDeleting(true);
    try {
      await linesApi.deleteLine(deleteConfirm.id);
      notifyMasterDataUpdated("line");
      setDeleteConfirm(null);
      await loadData();
    } catch (err) {
      console.error("Failed to delete sewing line:", err);
      // The server explains why (e.g. the line is used by plans/machines → deactivate it instead)
      alert(getErrorMessage(err, "Failed to delete the sewing line."));
    } finally {
      setIsDeleting(false);
    }
  };

  // Export to Excel
  const handleExport = () => {
    const exportData = lines.map((l) => ({
      "Line Code": l.lineCode,
      "Line Name": l.lineName,
      "Line Type": l.lineType || "PBS",
      "Floor / Location": l.floor || "",
      "Department": l.department || "Sewing Floor",
      "Line Supervisor": l.supervisorName || "",
      "IE In-Charge": l.ieInCharge || "",
      "QC Lead": l.qcInspector || "",
      "Workstations": l.workstationCount || 24,
      "No. of Operators": l.operatorCount || 0,
      "Floaters / Helpers": l.helperCount || 0,
      "No. of Machines": l.machineCount || 0,
      "Working Hours": Number(l.workingHours || 8).toFixed(1),
      "Capacity/Day (pcs)": l.capacityPerDay || 0,
      "Target Efficiency %": `${l.targetEfficiencyPercent}%`,
      "Operational Status": l.operationalStatus || "ACTIVE",
      "Active Style": l.currentStyle || "",
      "Active Bulletin": l.currentBulletin || "",
      "Notes": l.notes || "",
    }));

    exportToExcel(exportData, `Sewing_Lines_Master_${toLocalDateString()}`);
  };

  // Import from Excel
  const handleImport = async (file: File) => {
    if (loadError) {
      alert("The existing sewing lines could not be loaded, so the file can't be checked against them. Press Retry first.");
      return;
    }
    let data: Record<string, any>[];
    try {
      data = await readFromExcel<Record<string, any>>(file);
    } catch (err) {
      alert(`Could not read the file: ${getErrorMessage(err)}`);
      return;
    }
    // Rows with neither a code nor a name are skipped, as before
    const filled = data
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => (row["Line Code"] || row["lineCode"] || row["Line Name"] || row["lineName"]));
    if (filled.length === 0) {
      alert("The file has no data rows.");
      return;
    }

    // Validate every row first so a bad row doesn't leave a half-imported file
    const errors = new RowErrors();
    const seen = new Map<string, number>();
    const rows = filled.map(({ row, i }) => {
      const pick = (...keys: string[]) => {
        for (const k of keys) {
          const v = row[k];
          if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
        }
        return "";
      };
      // Blank keeps the usual default; anything else must be a valid number in range
      const num = (label: string, raw: string, fallback: number, min: number, max: number, whole: boolean) => {
        if (raw === "") return fallback;
        const n = Number(raw.replace("%", ""));
        if (!isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) {
          errors.add(i, `${label} must be ${whole ? "a whole number" : "a number"} from ${min} to ${max} (got "${raw}")`);
          return fallback;
        }
        return n;
      };
      const lineCode = pick("Line Code", "lineCode");
      const lineName = pick("Line Name", "lineName");
      const key = lineCode.toUpperCase();
      if (lineCode) {
        if (seen.has(key)) errors.add(i, `Line Code ${lineCode} is repeated (also on row ${seen.get(key)! + 2})`);
        else {
          seen.set(key, i);
          if (lines.some(l => l.lineCode.trim().toUpperCase() === key)) errors.add(i, `Line Code ${lineCode} already exists`);
        }
      }
      const operationalStatus = pick("Operational Status", "operationalStatus") || "ACTIVE";
      return {
        lineCode,
        lineName: lineName || `Line ${lineCode}`,
        lineType: (pick("Line Type", "lineType") || "PBS") as LineType,
        floor: pick("Floor / Location", "floor"),
        department: pick("Department", "department"),
        supervisorName: pick("Line Supervisor", "supervisorName"),
        ieInCharge: pick("IE In-Charge", "ieInCharge"),
        qcInspector: pick("QC Lead", "qcInspector"),
        workstationCount: num("Workstations", pick("Workstations", "workstationCount"), 24, 1, 500, true),
        operatorCount: num("No. of Operators", pick("No. of Operators", "operatorCount"), 20, 1, 500, true),
        helperCount: num("Floaters / Helpers", pick("Floaters / Helpers", "helperCount"), 2, 0, 500, true),
        machineCount: num("No. of Machines", pick("No. of Machines", "machineCount"), 22, 1, 500, true),
        workingHours: num("Working Hours", pick("Working Hours", "workingHours"), 8.0, 0.5, 24, false),
        capacityPerDay: num("Capacity/Day (pcs)", pick("Capacity/Day (pcs)", "capacityPerDay"), 1000, 1, 1000000, true),
        targetEfficiencyPercent: num("Target Efficiency %", pick("Target Efficiency %", "targetEfficiencyPercent"), 85.0, 1, 100, false),
        operationalStatus: operationalStatus as OperationalStatus,
        currentStyle: pick("Active Style", "currentStyle"),
        currentBulletin: pick("Active Bulletin", "currentBulletin"),
        notes: pick("Notes", "notes"),
        active: operationalStatus !== "IDLE",
      };
    });
    if (!errors.ok) {
      alert(`Nothing was imported. Fix these rows and try again:\n\n${errors.summary()}`);
      return;
    }

    let imported = 0;
    try {
      for (const row of rows) {
        await linesApi.createLine(row);
        imported++;
      }
      alert(`${imported} sewing lines imported successfully.`);
    } catch (err) {
      alert(`Imported ${imported} of ${rows.length} sewing lines, then stopped at row ${filled[imported].i + 2}: ${getErrorMessage(err)}`);
    } finally {
      await loadData();
    }
  };

  return (
    <div className="space-y-6 w-full">
      
      {/* ── Page Header ───────────────────────────────────────────── */}
      <PageHeader
        showImportExport={true}
        onExport={handleExport}
        onImport={handleImport}
        importTemplate={LINES_TEMPLATE}
        eyebrow="Physical Factory Floor Setup"
        title="Sewing Lines Master"

        action={
          <Button
            onClick={handleOpenCreate}
            size="md"
            className="bg-[#9C5B3C] hover:bg-[#854B31] text-white shadow-sm font-bold gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>New Sewing Line</span>
          </Button>
        }
      />

      {/* ── Executive Industrial Floor Telemetry Cards ─────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        
        {/* Active Lines */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.15 }}
          className="rounded-2xl border border-[#E6DDCE] bg-white p-4 shadow-xs flex items-center justify-between"
        >
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C7E6E]">Factory Lines</p>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-extrabold text-[#221912] font-mono">{kpiStats.totalLines}</span>
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                {kpiStats.activeLines} Active
              </span>
            </div>
            <p className="text-[11px] text-[#8C7E6E]">
              {kpiStats.changeoverLines > 0 ? `${kpiStats.changeoverLines} in style changeover` : "All active in production"}
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#E6DDCE] flex items-center justify-center text-[#9C5B3C] shadow-xs">
            <Building className="w-5 h-5" />
          </div>
        </motion.div>

        {/* Total Planned Manpower */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.15, delay: 0.04 }}
          className="rounded-2xl border border-[#E6DDCE] bg-white p-4 shadow-xs flex items-center justify-between"
        >
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C7E6E]">Total Planned Manpower</p>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-extrabold text-[#221912] font-mono">{kpiStats.totalManpower}</span>
              <span className="text-xs font-medium text-[#8C7E6E] font-mono">Ops</span>
            </div>
            <p className="text-[11px] text-[#8C7E6E]">
              {kpiStats.totalOps} Primary + {kpiStats.totalHelpers} Floater Helpers
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#E6DDCE] flex items-center justify-center text-[#9C5B3C] shadow-xs">
            <Users className="w-5 h-5" />
          </div>
        </motion.div>

        {/* Total Machines */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.15, delay: 0.08 }}
          className="rounded-2xl border border-[#E6DDCE] bg-white p-4 shadow-xs flex items-center justify-between"
        >
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C7E6E]">Total Machines</p>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-extrabold text-[#221912] font-mono">{kpiStats.totalMachines}</span>
              <span className="text-xs font-medium text-[#8C7E6E] font-mono">Mc</span>
            </div>
            <p className="text-[11px] text-[#8C7E6E]">
              Installed sewing &amp; press machines
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#E6DDCE] flex items-center justify-center text-[#9C5B3C] shadow-xs">
            <Cpu className="w-5 h-5" />
          </div>
        </motion.div>

        {/* Daily Plant Output Capacity */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.15, delay: 0.12 }}
          className="rounded-2xl border border-emerald-200/70 bg-white p-4 shadow-xs flex items-center justify-between"
        >
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">Daily Factory Capacity</p>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-extrabold text-emerald-950 font-mono">
                {kpiStats.totalCapacity.toLocaleString()}
              </span>
              <span className="text-xs font-medium text-emerald-700 font-mono">pcs/day</span>
            </div>
            <p className="text-[11px] text-emerald-600">
              Combined rated sewing throughput
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-700 shadow-xs">
            <Gauge className="w-5 h-5" />
          </div>
        </motion.div>
      </div>

      {/* ── Line Master Data Workspace ────────────────────────────── */}
      {loadError && <LoadErrorPanel what="sewing lines" message={loadError} onRetry={loadData} />}
      {!loadError && <LineList
        lines={lines}
        loading={loading}
        onInspect={(line) => setInspectingLine(line)}
        onEdit={handleOpenEdit}
        onDelete={handleDeletePrompt}
        onToggleActive={handleToggleActive}
      />}

      {/* ── Create / Edit Modal ───────────────────────────────────── */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingLine ? `Edit Sewing Line: ${editingLine.lineCode}` : "Register Commercial Sewing Line"}
        subtitle={
          editingLine
            ? "Update physical line layout type, capacity parameters, and personnel assignments."
            : "Register a new commercial garment sewing line with industrial engineering specifications."
        }
        className="max-w-4xl"
      >
        <LineForm
          initialData={editingLine}
          suggestedLineCode={suggestedLineCode}
          onSubmit={handleFormSubmit}
          onCancel={() => setIsModalOpen(false)}
        />
      </Modal>

      {/* ── Line Detail / Inspection Modal ────────────────────────── */}
      <LineDetailModal
        line={inspectingLine}
        isOpen={!!inspectingLine}
        onClose={() => setInspectingLine(null)}
        onEdit={(line) => {
          setInspectingLine(null);
          handleOpenEdit(line);
        }}
      />

      {/* ── Delete Confirmation Dialog ────────────────────────────── */}
      <Modal
        isOpen={!!deleteConfirm}
        onClose={() => setDeleteConfirm(null)}
        title="Confirm Delete Sewing Line"
        className="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <div className="flex items-start gap-3 p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-800">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Are you sure you want to delete this sewing line?</p>
              <p className="text-rose-700">
                You are about to delete <strong className="font-semibold">{deleteConfirm?.name}</strong>. Only a line that isn't used by any plan, design or machine can be deleted; otherwise deactivate it instead.
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setDeleteConfirm(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-rose-600 hover:bg-rose-700 text-white font-bold"
              onClick={handleConfirmDelete}
              loading={isDeleting}
            >
              Delete Line
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Activity History ──────────────────────────────────────── */}
      <RecentActivityLog entityType="SEWING_LINE" />
    </div>
  );
}
