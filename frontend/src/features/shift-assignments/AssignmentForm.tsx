import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { PremiumSelect } from "../../components/ui/PremiumUI";
import type { ShiftAssignment } from "./api";
import type { Operator } from "../operators/api";
import type { Shift } from "../shifts/types";
import { toLocalDateString } from "../../utils/date";
import { useSubmitGuard } from "../../utils/useSubmitGuard";

interface AssignmentFormProps {
  operators: Operator[];
  shifts: Shift[];
  assignments: ShiftAssignment[];
  onSubmit: (data: Omit<ShiftAssignment, "id" | "status" | "createdAt">[]) => void | Promise<void>;
  onCancel: () => void;
}

export function AssignmentForm({ operators, shifts, assignments, onSubmit, onCancel }: AssignmentFormProps) {
  const [search, setSearch] = useState("");
  const [formData, setFormData] = useState({
    operatorIds: [] as string[],
    shiftId: "",
    effectiveFrom: toLocalDateString(),
    effectiveTo: "", // empty means null
  });

  const submit = useSubmitGuard();
  const [missing, setMissing] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.operatorIds.length === 0 || !formData.shiftId) {
      setMissing(formData.operatorIds.length === 0 ? "Select at least one operator." : "Select a shift.");
      return;
    }
    setMissing(null);
    
    const assignments = formData.operatorIds.map(opId => ({
      operatorId: opId,
      shiftId: formData.shiftId,
      effectiveFrom: formData.effectiveFrom,
      effectiveTo: formData.effectiveTo || null,
    }));
    
    submit.run(() => onSubmit(assignments));
  };

  const toggleOperator = (opId: string) => {
    setFormData(prev => ({
      ...prev,
      operatorIds: prev.operatorIds.includes(opId)
        ? prev.operatorIds.filter(id => id !== opId)
        : [...prev.operatorIds, opId]
    }));
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {missing && (
        <div role="alert" className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 font-semibold">{missing}</div>
      )}
      {submit.error && (
        <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-semibold">{submit.error}</div>
      )}
      <div className="grid grid-cols-1 gap-6 mb-6">
        <div className="flex flex-col space-y-1.5">
          <label className="text-[11px] font-semibold tracking-[0.1em] uppercase text-[#475569]">Operators</label>
          <div className="relative mb-2">
            <input
              type="text"
              placeholder="Search operators..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-8 text-[11px] bg-white border border-[#E6DDCE] rounded-sm pl-3 pr-3 text-[#221912] focus:outline-none focus:border-[#9C5B3C] focus:ring-1 focus:ring-[#9C5B3C]/20"
            />
          </div>
          <div className="h-40 overflow-y-auto bg-white border border-[#E6DDCE] rounded-sm p-2 space-y-1">
            {operators
              .filter(op => op.name.toLowerCase().includes(search.toLowerCase()) || op.employeeId.toLowerCase().includes(search.toLowerCase()))
              .map(op => {
                const isAlreadyAssigned = formData.shiftId && assignments.some(a => 
                  String(a.operatorId) === String(op.id) && 
                  String(a.shiftId) === String(formData.shiftId) && 
                  (a.status.toUpperCase() === "ACTIVE" || a.status.toUpperCase() === "SCHEDULED")
                );

                return (
                  <label key={op.id} className={`flex items-center justify-between gap-2 p-1.5 rounded cursor-pointer ${isAlreadyAssigned ? 'bg-[#FAF7F2] opacity-60 cursor-not-allowed' : 'hover:bg-[#FAF7F2]'}`}>
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={!!isAlreadyAssigned}
                        checked={formData.operatorIds.includes(String(op.id))}
                        onChange={() => toggleOperator(String(op.id))}
                        className="rounded-sm border-[#E6DDCE] text-[#9C5B3C] accent-[#9C5B3C] focus:ring-[#9C5B3C] disabled:opacity-50"
                      />
                      <span className="text-sm text-[#221912]">{op.employeeId} - {op.name}</span>
                    </div>
                    {isAlreadyAssigned && (
                      <span className="text-[10px] font-bold text-[#9C5B3C] uppercase tracking-wide">Already Assigned</span>
                    )}
                  </label>
                );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="flex flex-col space-y-1.5">
          <label className="text-[11px] font-semibold tracking-[0.1em] uppercase text-[#475569]">Shift</label>
          <PremiumSelect
            value={formData.shiftId}
            onChange={(val) => setFormData(p => ({ ...p, shiftId: val }))}
            options={[
              { value: "", label: "Select a shift..." },
              ...shifts.map(sh => ({ value: sh.id, label: `${sh.shiftName} (${sh.startTime} - ${sh.endTime})` }))
            ]}
          />
        </div>

        <Input
          label="Effective From"
          type="date"
          value={formData.effectiveFrom}
          onChange={(e) => setFormData(p => ({ ...p, effectiveFrom: e.target.value }))}
          required
        />
        
        <Input
          label="Effective To"
          type="date"
          value={formData.effectiveTo}
          onChange={(e) => setFormData(p => ({ ...p, effectiveTo: e.target.value }))}
          hint="Leave blank if assigning indefinitely"
        />
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-5 border-t border-[#F1F5F9]">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" loading={submit.saving} disabled={submit.saving}>Assign Shift</Button>
      </div>
    </form>
  );
}

