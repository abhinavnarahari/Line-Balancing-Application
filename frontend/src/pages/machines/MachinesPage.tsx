import { useState, useEffect } from "react";
import { LoadErrorPanel } from "../../components/common/LoadErrorPanel";
import { Plus } from "lucide-react";
import { PageHeader } from "../../components/ui/PremiumUI";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { machinesApi, type Machine, type MachineStatus } from "../../features/machines/api";
import { linesApi, type SewingLine } from "../../features/lines/api";
import { MachineList } from "../../features/machines/MachineList";
import { MachineForm } from "../../features/machines/MachineForm";
import { exportToExcel, readFromExcel } from "../../utils/excel";
import { RowErrors } from "../../utils/importParsing";
import { getErrorMessage } from "../../lib/api";
import { MACHINES_TEMPLATE } from "../../utils/importTemplates";
import { notifyMasterDataUpdated, useMasterDataSubscription } from "../../utils/masterDataEvents";
import { toLocalDateString } from "../../utils/date";

export function MachinesPage() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [lines, setLines] = useState<SewingLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingMachine, setEditingMachine] = useState<Machine | null>(null);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [machData, lineData] = await Promise.all([
        machinesApi.getMachines(),
        linesApi.getLines(true),
      ]);
      setMachines(machData);
      setLines(lineData);
    } catch (err) {
      console.error("Failed to load machines data:", err);
      setLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useMasterDataSubscription(["line", "machine", "all"], loadData);

  const handleOpenCreate = () => {
    setEditingMachine(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (machine: Machine) => {
    setEditingMachine(machine);
    setIsModalOpen(true);
  };

  const handleFormSubmit = async (data: Omit<Machine, "id" | "createdAt" | "updatedAt">) => {
    try {
      if (editingMachine) {
        await machinesApi.updateMachine(editingMachine.id, data);
      } else {
        await machinesApi.createMachine(data);
      }
      setIsModalOpen(false);
      notifyMasterDataUpdated("machine");
      loadData();
    } catch (err) {
      console.error("Failed to save machine:", err);
      throw err; // shown inside the form (useSubmitGuard)
    }
  };

  const handleToggleActive = async (id: string | number) => {
    try {
      await machinesApi.toggleStatus(id);
      notifyMasterDataUpdated("machine");
      loadData();
    } catch (err) {
      console.error("Failed to toggle machine status:", err);
      alert(getErrorMessage(err, "Failed to change the machine status."));
    }
  };

  const handleExport = () => {
    const data = machines.map((m) => ({
      "Machine Code": m.machineCode,
      "Machine Type": m.machineType,
      "Brand": m.brand || "",
      "Model": m.model || "",
      "Serial Number": m.serialNo || "",
      "Assigned Line": m.lineName || m.lineCode || "Unassigned",
      "Status": m.status || (m.active ? "AVAILABLE" : "IDLE"),
    }));
    exportToExcel(data, `Sewing_Machines_Inventory_${toLocalDateString()}`);
  };

  const handleImport = async (file: File) => {
    if (loadError) {
      alert("The existing machines could not be loaded, so the file can't be checked against them. Press Retry first.");
      return;
    }
    let data: Record<string, any>[];
    try {
      data = await readFromExcel<Record<string, any>>(file);
    } catch (err) {
      alert(`Could not read the file: ${getErrorMessage(err)}`);
      return;
    }
    // Completely blank rows are skipped, as before
    const filled = data
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => Object.values(row).some(v => v !== null && v !== undefined && String(v).trim() !== ""));
    if (filled.length === 0) {
      alert("The file has no data rows.");
      return;
    }

    // Validate every row first so a bad row doesn't leave a half-imported file
    const STATUSES: MachineStatus[] = ["AVAILABLE", "IN_USE", "UNDER_MAINTENANCE", "IDLE"];
    const errors = new RowErrors();
    const seen = new Map<string, number>();
    const rows = filled.map(({ row, i }) => {
      const machineCode = String(row["Machine Code"] ?? "").trim();
      const machineType = String(row["Machine Type"] ?? "").trim();
      const rawStatus = String(row["Status"] ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
      const status = (rawStatus || "AVAILABLE") as MachineStatus;
      const key = machineCode.toUpperCase();
      if (!machineCode) errors.add(i, "Machine Code is required");
      else if (seen.has(key)) errors.add(i, `Machine Code ${machineCode} is repeated (also on row ${seen.get(key)! + 2})`);
      else {
        seen.set(key, i);
        if (machines.some(m => m.machineCode.trim().toUpperCase() === key)) errors.add(i, `Machine Code ${machineCode} already exists`);
      }
      if (!machineType) errors.add(i, "Machine Type is required");
      if (!STATUSES.includes(status)) errors.add(i, `Status must be one of ${STATUSES.join(", ")} (got "${row["Status"]}")`);
      return {
        machineCode,
        machineType,
        brand: row["Brand"] ? String(row["Brand"]).trim() : undefined,
        model: row["Model"] ? String(row["Model"]).trim() : undefined,
        serialNo: row["Serial Number"] ? String(row["Serial Number"]).trim() : undefined,
        status,
        active: status !== "IDLE" && status !== "UNDER_MAINTENANCE",
      };
    });
    if (!errors.ok) {
      alert(`Nothing was imported. Fix these rows and try again:\n\n${errors.summary()}`);
      return;
    }

    let imported = 0;
    try {
      for (const row of rows) {
        await machinesApi.createMachine(row);
        imported++;
      }
      alert(`${imported} machines imported successfully.`);
    } catch (err) {
      alert(`Imported ${imported} of ${rows.length} machines, then stopped at row ${filled[imported].i + 2}: ${getErrorMessage(err)}`);
    } finally {
      await loadData();
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        showImportExport={true}
        onExport={handleExport}
        onImport={handleImport}
        importTemplate={MACHINES_TEMPLATE}
        eyebrow="Equipment & Assets"
        title="Machine Master Inventory"
        action={
          <Button variant="primary" onClick={handleOpenCreate}>
            <Plus className="w-4 h-4 mr-1.5" />
            Register Machine
          </Button>
        }
      />

      {loadError && <LoadErrorPanel what="machines" message={loadError} onRetry={loadData} />}
      {!loadError && <MachineList
        machines={machines}
        lines={lines}
        loading={loading}
        onEdit={handleOpenEdit}
        onToggleActive={handleToggleActive}
      />}

      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingMachine ? "Edit Machine Asset" : "Register New Machine"}
        maxWidth="max-w-2xl"
      >
        <MachineForm
          existingMachines={machines}
          initialData={editingMachine}
          lines={lines}
          onSubmit={handleFormSubmit}
          onCancel={() => setIsModalOpen(false)}
        />
      </Modal>
    </div>
  );
}
