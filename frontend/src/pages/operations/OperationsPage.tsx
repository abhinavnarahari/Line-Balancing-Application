import { useState, useEffect, useMemo } from "react";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { Plus, Scissors, Activity, CheckCircle2 } from "lucide-react";
import { motion } from "framer-motion";
import { PageHeader, RecentActivityLog } from "../../components/ui/PremiumUI";
import { Modal } from "../../components/ui/Modal";
import { Button } from "../../components/ui/Button";
import { OperationList } from "../../features/operations/OperationList";
import { OperationForm } from "../../features/operations/OperationForm";
import { OperationRatingModal } from "../../features/operations/OperationRatingModal";
import { OperationAffinityModal } from "../../features/operations/OperationAffinityModal";
import { operationsApi, type Operation, type OperationAffinity } from "../../features/operations/api";
import { exportToExcel, readFromExcel } from "../../utils/excel";
import { OPERATIONS_TEMPLATE } from "../../utils/importTemplates";
import { notifyMasterDataUpdated } from "../../utils/masterDataEvents";
import { toLocalDateString } from "../../utils/date";
import { loadFailed } from "../../components/common/GlobalErrorToaster";
import { RowErrors } from "../../utils/importParsing";
import { getErrorMessage } from "../../lib/api";

export function OperationsPage() {
  const [operations, setOperations] = useState<Operation[]>([]);
  const [affinities, setAffinities] = useState<OperationAffinity[]>([]);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingOperation, setEditingOperation] = useState<Operation | null>(null);
  const [selectedOperationForRating, setSelectedOperationForRating] = useState<Operation | null>(null);
  const [selectedOpForAffinity, setSelectedOpForAffinity] = useState<Operation | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadOperations = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [ops, affs] = await Promise.all([
        operationsApi.getOperations(),
        operationsApi.getAllAffinities().catch(loadFailed([]))
      ]);
      setOperations(ops);
      setAffinities(affs);
    } catch (err) {
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOperations();
  }, []);

  // Executive KPI summary stats
  const kpiStats = useMemo(() => {
    const total = operations.length;
    const active = operations.filter(o => o.active);
    const avgSmv = operations.length > 0
      ? (operations.reduce((sum, o) => sum + (o.standardSmv || 0.5), 0) / operations.length).toFixed(2)
      : "0.50";

    return {
      total,
      activeCount: active.length,
      avgSmv,
    };
  }, [operations]);

  // Errors are shown inside the form (OperationForm's submit guard), so the dialog stays open to fix them
  const handleSubmit = async (data: Omit<Operation, "id" | "createdAt" | "updatedAt">) => {
    if (editingOperation) await operationsApi.updateOperation(editingOperation.id, data);
    else await operationsApi.createOperation(data);
    notifyMasterDataUpdated("operation");
    await loadOperations();
    setIsFormOpen(false);
    setEditingOperation(null);
  };

  const handleEdit = (op: Operation) => {
    setEditingOperation(op);
    setIsFormOpen(true);
  };

  const handleToggleActive = async (id: string | number) => {
    try {
      await operationsApi.toggleActive(id);
      notifyMasterDataUpdated("operation");
      await loadOperations();
    } catch (err) {
      alert(getErrorMessage(err, "Failed to change the operation's status."));
    }
  };

  const handleDelete = async (id: string | number) => {
    try {
      await operationsApi.deleteOperation(id);
      notifyMasterDataUpdated("operation");
      await loadOperations();
    } catch (err) {
      console.error(err);
      alert(getErrorMessage(err, "Failed to delete operation."));
    }
  };

  const handleClose = () => {
    setIsFormOpen(false);
    setEditingOperation(null);
  };

  const handleExport = () => {
    const data = operations.map(op => ({
      "Operation Code": op.operationCode,
      "Name": op.name,
      "Machine Type": op.machineType || "Single Needle Lockstitch",
      "Description": op.description || "",
      "Standard SMV (sec)": Math.round(Number(op.standardSmv || 0.5) * 60 * 10) / 10,
      "Sequence": op.sequence,
      "Status": op.active ? "Active" : "Inactive"
    }));
    exportToExcel(data, `Operations_Master_${toLocalDateString()}`);
  };

  const handleImport = async (file: File) => {
    if (loadError) {
      alert("The existing operations could not be loaded, so the file can't be checked against them. Press Retry first.");
      return;
    }
    let data: Record<string, any>[];
    try {
      data = await readFromExcel<Record<string, any>>(file);
    } catch (err) {
      alert(`Could not read the file: ${getErrorMessage(err)}`);
      return;
    }
    if (data.length === 0) {
      alert("The file has no data rows.");
      return;
    }

    // Validate every row first; existing operations are matched by Operation Code only
    const errors = new RowErrors();
    const seenCodes = new Map<string, number>();
    const rows = data.map((row, i) => {
      const opCode = String(row["Operation Code"] ?? "").trim().toUpperCase();
      const name = String(row["Name"] ?? "").trim();
      const existing = opCode ? operations.find(o => o.operationCode.toUpperCase() === opCode) : undefined;
      // A column left out of the file (or a blank cell) keeps the existing value on update
      const has = (key: string) => row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== "";
      const rawSec = row["Standard SMV (sec)"] ?? row["Standard SMV (Sec)"] ?? row["Standard SMV"] ?? row["SMV (sec)"] ?? row["SMV (Sec)"] ?? row["SMV"];
      const smvBlank = rawSec === undefined || rawSec === null || String(rawSec).trim() === "";
      const parsedSec = smvBlank ? NaN : Number(String(rawSec).trim());

      if (!opCode) {
        errors.add(i, "Operation Code is required");
      } else if (seenCodes.has(opCode)) {
        errors.add(i, `Operation Code ${opCode} is repeated (also on row ${seenCodes.get(opCode)! + 2})`);
      } else {
        seenCodes.set(opCode, i);
      }
      if (!name && !existing) errors.add(i, "Name is required for a new operation");
      if (name) {
        const clash = operations.find(o => o.name.trim().toLowerCase() === name.toLowerCase() && o.operationCode.toUpperCase() !== opCode);
        if (clash) errors.add(i, `Name "${name}" already belongs to operation ${clash.operationCode}`);
      }
      if (smvBlank) {
        if (!existing) errors.add(i, "Standard SMV (sec) is required for a new operation");
      } else if (!isFinite(parsedSec) || parsedSec <= 0) {
        errors.add(i, `Standard SMV (sec) must be a positive number (got "${rawSec}")`);
      }
      if (has("Sequence") && !/^-?\d+$/.test(String(row["Sequence"]).trim())) {
        errors.add(i, `Sequence must be a whole number (got "${row["Sequence"]}")`);
      }

      const payload = {
        operationCode: opCode,
        name: name || existing?.name || "",
        machineType: row["Machine Type"] || existing?.machineType || "Single Needle Lockstitch",
        description: has("Description") ? row["Description"] : (existing?.description ?? ""),
        standardSmv: smvBlank && existing ? Number(existing.standardSmv) : parsedSec / 60,
        sequence: has("Sequence") ? (parseInt(row["Sequence"]) || 0) : (existing?.sequence ?? 0),
        active: has("Status")
          ? row["Status"] === true || String(row["Status"]).trim().toLowerCase() !== "inactive"
          : (existing?.active ?? true)
      };
      return { existing, payload };
    });
    if (!errors.ok) {
      alert(`Nothing was imported. Fix these rows and try again:\n\n${errors.summary()}`);
      return;
    }

    let imported = 0;
    try {
      for (const { existing, payload } of rows) {
        if (existing) {
          await operationsApi.updateOperation(existing.id, payload);
        } else {
          await operationsApi.createOperation(payload);
        }
        imported++;
      }
      alert(`${imported} operations imported successfully.`);
    } catch (err) {
      alert(`Imported ${imported} of ${rows.length} operations, then stopped at row ${imported + 2}: ${getErrorMessage(err)}`);
    } finally {
      notifyMasterDataUpdated("operation");
      await loadOperations();
    }
  };

  return (
    <div className="space-y-6 w-full">
      {/* ── Page Header ───────────────────────────────────────────── */}
      <PageHeader
        showImportExport={true}
        onExport={handleExport}
        onImport={handleImport}
        importTemplate={OPERATIONS_TEMPLATE}
        eyebrow="Industrial Engineering"
        title="Operation Master & SMV Benchmark"

        action={
          !isFormOpen && (
            <Button
              onClick={() => { setEditingOperation(null); setIsFormOpen(true); }}
              size="md"
              className="bg-[#9C5B3C] hover:bg-[#854D33] text-white shadow-sm"
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Add Operation
            </Button>
          )
        }
      />

      {/* ── Executive KPI Cards ───────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Total Operations */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="rounded-2xl border border-[#E6DDCE] bg-white p-4 shadow-xs flex items-center justify-between"
        >
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C7E6E]">Total Operations</p>
            <p className="text-2xl font-extrabold text-[#221912] font-mono">{kpiStats.total}</p>
            <p className="text-[11px] font-medium text-[#8C7E6E]">Standard work catalog</p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#E6DDCE] flex items-center justify-center text-[#9C5B3C] shadow-xs">
            <Scissors className="w-5 h-5" />
          </div>
        </motion.div>

        {/* Active on Production */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, delay: 0.05 }}
          className="rounded-2xl border border-emerald-200/70 bg-gradient-to-br from-white to-emerald-50/40 p-4 shadow-xs flex items-center justify-between"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">Active Operations</p>
            </div>
            <p className="text-2xl font-extrabold text-emerald-900 font-mono">{kpiStats.activeCount}</p>
            <p className="text-[11px] font-medium text-emerald-700">Available in bulletins</p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center text-emerald-700 shadow-xs">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </motion.div>

        {/* Average Standard SMV */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, delay: 0.1 }}
          className="rounded-2xl border border-[#E6DDCE] bg-white p-4 shadow-xs flex items-center justify-between"
        >
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#8C7E6E]">Average Standard SMV</p>
            <p className="text-2xl font-extrabold text-[#9C5B3C] font-mono">
              {(parseFloat(kpiStats.avgSmv) * 60).toFixed(0)} <span className="text-base font-semibold text-[#8C7E6E]">sec</span>
            </p>
            <p className="text-[11px] font-medium text-[#8C7E6E]">Across catalog operations</p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#E6DDCE] flex items-center justify-center text-[#9C5B3C] shadow-xs">
            <Activity className="w-5 h-5" />
          </div>
        </motion.div>
      </div>

      {/* ── Modal Form ────────────────────────────────────────────── */}
      <Modal
        isOpen={isFormOpen}
        onClose={handleClose}
        title={editingOperation ? "Edit Operation" : "Create New Standard Operation"}
        subtitle="Define target cycle time in seconds, standard SMV, and machinery requirements."
      >
        <OperationForm
          existingOperations={operations}
          initialData={editingOperation}
          onSubmit={handleSubmit}
          onCancel={handleClose}
        />
      </Modal>

      {/* ── Operation Rating Benchmark Modal ───────────────────────── */}
      <OperationRatingModal
        isOpen={Boolean(selectedOperationForRating)}
        onClose={() => setSelectedOperationForRating(null)}
        operation={selectedOperationForRating}
        onOperationUpdated={loadOperations}
      />

      {/* ── Operation Affinity Modal ───────────────────────────────── */}
      <OperationAffinityModal
        isOpen={Boolean(selectedOpForAffinity)}
        onClose={() => setSelectedOpForAffinity(null)}
        operation={selectedOpForAffinity}
        allOperations={operations}
        onUpdated={loadOperations}
      />

      {/* ── Data Grid ─────────────────────────────────────────────── */}
      {loadError && <LoadErrorPanel what="operations" message={loadError} onRetry={loadOperations} />}
      {!loadError && <OperationList
        operations={operations}
        affinities={affinities}
        onEdit={handleEdit}
        onToggleActive={handleToggleActive}
        onDelete={handleDelete}
        onViewRating={(op) => setSelectedOperationForRating(op)}
        onManageAffinities={(op) => setSelectedOpForAffinity(op)}
        loading={loading}
      />}
    
      {/* ── Activity History ──────────────────────────────────────── */}
      <RecentActivityLog entityType="OPERATION" />
    </div>
  );
}
