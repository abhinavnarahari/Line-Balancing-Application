import { api } from "../../lib/api";

export interface Holiday { date: string; description?: string | null }

export interface PlanningMonth {
  id: number;
  code: string;
  name?: string | null;
  startDate: string;
  endDate: string;
  plannedDaysOverride?: number | null;
  plannedDays: number;
  workingDays: number;
  calendarDays: number;
  sundayOff: boolean;
  overPlanPercent: number;
  status: string;
  notes?: string | null;
  holidays: Holiday[];
  workingDates: string[];
  mrpLineCount: number;
  mrpAllocation: number;
  planEntryCount: number;
  plannedQuantity: number;
}

export interface MonthRequest {
  code: string;
  name?: string;
  startDate: string;
  endDate: string;
  plannedDays?: number | null;
  sundayOff: boolean;
  overPlanPercent: number;
  status?: string;
  notes?: string;
  holidays: Holiday[];
}

export interface MrpRow {
  rowNumber?: number;
  unitCode?: string;
  styleNo: string;
  vertical?: string;
  prodGroup?: string;
  changedCapacity?: number | null;
  smv?: number | null;
  availableMinutes?: number | null;
  efficiencyPercent?: number | null;
  manpower?: number | null;
  criticalQty?: number | null;
  dayPlan4Week?: number | null;
  dayPlan5Week?: number | null;
  indicator?: string;
}

export interface MrpLine extends MrpRow {
  id: number;
  styleId: number;
  perDayAllocation: number;
  monthAllocation: number;
}

export interface MrpImportResult { imported: number; units: string[]; replaced: number; createdStyles: string[] }

export interface PlanLine {
  id: number;
  lineCode: string;
  lineName: string;
  unitCode?: string | null;
  productCategory?: string | null;
  supervisorName?: string | null;
  operatorCount?: number;
  helperCount?: number;
  capacityPerDay?: number;
}

export interface PlanEntry {
  id: number;
  lineId: number;
  styleId: number;
  styleNo: string;
  date: string;
  quantity: number;
  changeover: boolean;
  manual: boolean;
}

/** Pieces per day a line can make of an MRP style (tailors × shift minutes × efficiency ÷ SMV) */
export interface PlanCapacity { lineId: number; styleId: number; perDay: number }

export interface PlanGrid { month: PlanningMonth; lines: PlanLine[]; entries: PlanEntry[]; mrp: MrpLine[]; capacities?: PlanCapacity[] }

export interface PlanFillRequest { lineId: number; styleId: number; fromDate: string; toDate: string; quantity: number; changeoverFirstDay?: boolean }
export interface PlanFillResult { days: number; saved: number; removed: number }

export type ReleaseState = "NOT_RELEASED" | "UP_TO_DATE" | "CHANGED" | "NO_BULLETIN" | "REMOVED";
/** One line × style of the month's plan and where it stands in Planned Lines & Balancing */
export interface ReleaseRow {
  lineId: number; lineCode: string; lineName?: string | null;
  styleId: number; styleNo: string;
  plannedQty: number; plannedDays: number; firstDate?: string | null; lastDate?: string | null; dailyTarget: number;
  bulletinId?: number | null; bulletinCode?: string | null; bulletinStatus?: string | null;
  orderId?: number | null; orderNo?: string | null; linePlanId?: number | null; linePlanStatus?: string | null; shiftId?: number | null;
  releasedQty?: number | null; releasedDailyTarget?: number | null; releasedBy?: string | null; releasedAt?: string | null;
  state: ReleaseState; message?: string | null;
}
export interface ReleaseResult { created: number; updated: number; skipped: number; messages: string[]; rows: ReleaseRow[] }

export interface Shortfall { unitCode: string; styleNo: string; required: number; planned: number; reason: string }
export interface SuggestResult { entriesCreated: number; linesUsed: number; keptManualEntries: number; keptPastEntries: number; fromDate: string; shortfalls: Shortfall[] }

export interface StyleSummaryRow {
  unitCode?: string | null;
  styleId?: number | null;
  styleNo?: string | null;
  vertical?: string | null;
  smv?: number | null;
  perDayAllocation: number;
  allocation: number;
  productionPlan: number;
  demandVsPlanPercent?: number | null;
  mtdPlan: number;
  actual: number;
  againstPlanPercent?: number | null;
  monthFulfilmentPercent?: number | null;
  actualPerDay?: number | null;
  askPerDay?: number | null;
  actualEfficiencyPercent?: number | null;
  sapQuantity?: number | null;
  sapDifference?: number | null;
  linesPlanned: number;
}

export interface StyleSummary {
  month: PlanningMonth;
  asOf: string;
  plannedDays: number;
  workedDays: number;
  balanceDays: number;
  rows: StyleSummaryRow[];
  total: StyleSummaryRow;
}

export interface LineDayCell {
  date: string;
  plan?: number | null;
  actual?: number | null;
  source?: "DAY_END" | "RUNS" | null;
  tailors?: number | null;
  helpers?: number | null;
  efficiencyPercent?: number | null;
  changeover: boolean;
  remarks?: string | null;
}

export interface LineSummaryRow {
  lineId: number;
  lineCode: string;
  lineName: string;
  unitCode?: string | null;
  supervisorName?: string | null;
  styleId: number;
  styleNo: string;
  vertical?: string | null;
  smv?: number | null;
  productionPlan: number;
  tillDatePlan: number;
  actual: number;
  averageEfficiencyPercent?: number | null;
  days: LineDayCell[];
}

export interface LineSummary { month: PlanningMonth; asOf: string; workedDays: number; rows: LineSummaryRow[] }

export interface LineDayOutputRow {
  id?: number | null;
  date: string;
  lineId: number;
  lineCode: string;
  lineName: string;
  unitCode?: string | null;
  supervisorName?: string | null;
  styleId: number;
  styleNo: string;
  plannedQty?: number | null;
  runsQty?: number | null;
  outputQty?: number | null;
  tailors?: number | null;
  helpers?: number | null;
  efficiencyPercent?: number | null;
  remarks?: string | null;
  enteredBy?: string | null;
}

export interface LineDayOutputRequest {
  date: string;
  lineId: number;
  styleId: number;
  outputQty: number;
  tailors?: number | null;
  helpers?: number | null;
  remarks?: string;
}

export interface LineLoss {
  id: number;
  date: string;
  lineId: number;
  lineCode: string;
  styleId?: number | null;
  styleNo?: string | null;
  reason: string;
  lostQty?: number | null;
  lostMinutes?: number | null;
  remarks?: string | null;
  enteredBy?: string | null;
}

export interface LossRequest {
  date: string;
  lineId: number;
  styleId?: number | null;
  reason: string;
  lostQty?: number | null;
  lostMinutes?: number | null;
  remarks?: string;
}

export interface SapRow { rowNumber?: number; date: string; unitCode?: string; styleNo: string; quantity: number }
export interface SapOutput { id: number; date: string; unitCode: string; styleId: number; styleNo: string; quantity: number }

export interface JobOrder {
  id: number;
  joNumber: string;
  styleId: number;
  styleNo: string;
  orderId?: number | null;
  orderNo?: string | null;
  unitCode?: string | null;
  plant?: string | null;
  material?: string | null;
  orderType?: string | null;
  quantity: number;
  releaseDate?: string | null;
  status: string;
  remarks?: string | null;
}

export interface JobOrderRequest {
  rowNumber?: number;
  joNumber: string;
  styleNo: string;
  orderNo?: string;
  unitCode?: string;
  plant?: string;
  material?: string;
  orderType?: string;
  quantity: number;
  releaseDate?: string | null;
  status?: string;
  remarks?: string;
}

export const LOSS_REASON_LABELS: Record<string, string> = {
  JO_RELEASE_DELAY: "JO release delay",
  PRINTING_DELAY: "Printing delay",
  CUTTING_DELAY: "Cutting delay",
  MATERIAL_SHORTAGE: "Material shortage",
  MACHINE_BREAKDOWN: "Machine breakdown",
  ABSENTEEISM: "Absenteeism",
  STYLE_CHANGEOVER: "Style changeover",
  OTHER: "Other",
};

export const JO_STATUS_LABELS: Record<string, string> = {
  RELEASED: "Released",
  CUT: "Cut",
  PRINTED: "Printed",
  IN_SUPERMARKET: "In supermarket",
  ISSUED_TO_LINE: "Issued to line",
  COMPLETED: "Completed",
};

export const planningApi = {
  getMonths: (): Promise<PlanningMonth[]> => api.get("/planning/months"),
  createMonth: (m: MonthRequest): Promise<PlanningMonth> => api.post("/planning/months", m),
  updateMonth: (id: number, m: MonthRequest): Promise<PlanningMonth> => api.put(`/planning/months/${id}`, m),
  deleteMonth: (id: number): Promise<void> => api.delete(`/planning/months/${id}`),

  getMrp: (monthId: number): Promise<MrpLine[]> => api.get(`/planning/months/${monthId}/mrp`),
  importMrp: (monthId: number, rows: MrpRow[]): Promise<MrpImportResult> =>
    api.post(`/planning/months/${monthId}/mrp/import`, { rows }, { timeout: 120000 }),
  deleteMrpLine: (monthId: number, id: number): Promise<void> => api.delete(`/planning/months/${monthId}/mrp/${id}`),

  getPlan: (monthId: number): Promise<PlanGrid> => api.get(`/planning/months/${monthId}/plan`),
  suggestPlan: (monthId: number, body: { unitCode?: string; keepManual?: boolean; rampUp?: boolean; fromDate?: string }): Promise<SuggestResult> =>
    api.post(`/planning/months/${monthId}/plan/suggest`, body, { timeout: 120000 }),
  saveCell: (monthId: number, body: { lineId: number; styleId: number; date: string; quantity: number; changeover?: boolean }): Promise<PlanEntry | null> =>
    api.put(`/planning/months/${monthId}/plan/cells`, body),
  fillRow: (monthId: number, body: PlanFillRequest): Promise<PlanFillResult> => api.put(`/planning/months/${monthId}/plan/rows`, body),
  getRelease: (monthId: number): Promise<ReleaseRow[]> => api.get(`/planning/months/${monthId}/release`),
  release: (monthId: number, rows: { lineId: number; styleId: number }[]): Promise<ReleaseResult> =>
    api.post(`/planning/months/${monthId}/release`, { rows }),
  clearPlan: (monthId: number, unitCode: string | undefined, onlySuggested: boolean): Promise<{ deleted: number }> =>
    api.delete(`/planning/months/${monthId}/plan`, { params: { unitCode: unitCode || undefined, onlySuggested } }),

  getStyleSummary: (monthId: number, asOf?: string, unitCode?: string): Promise<StyleSummary> =>
    api.get(`/planning/months/${monthId}/style-summary`, { params: { asOf: asOf || undefined, unitCode: unitCode || undefined } }),
  getLineSummary: (monthId: number, asOf?: string, unitCode?: string): Promise<LineSummary> =>
    api.get(`/planning/months/${monthId}/line-summary`, { params: { asOf: asOf || undefined, unitCode: unitCode || undefined } }),

  getSapOutputs: (from: string, to: string): Promise<SapOutput[]> => api.get("/planning/sap-outputs", { params: { from, to } }),
  importSap: (rows: SapRow[]): Promise<{ imported: number }> => api.post("/planning/sap-outputs/import", { rows }, { timeout: 120000 }),

  getJobOrders: (): Promise<JobOrder[]> => api.get("/planning/job-orders"),
  createJobOrder: (jo: JobOrderRequest): Promise<JobOrder> => api.post("/planning/job-orders", jo),
  updateJobOrder: (id: number, jo: JobOrderRequest): Promise<JobOrder> => api.put(`/planning/job-orders/${id}`, jo),
  updateJobOrderStatus: (id: number, status: string): Promise<JobOrder> => api.patch(`/planning/job-orders/${id}/status`, { status }),
  deleteJobOrder: (id: number): Promise<void> => api.delete(`/planning/job-orders/${id}`),
  importJobOrders: (rows: JobOrderRequest[]): Promise<{ created: number; updated: number }> =>
    api.post("/planning/job-orders/import", { rows }, { timeout: 120000 }),
};

export const lineOutputApi = {
  getDay: (date: string): Promise<LineDayOutputRow[]> => api.get("/line-outputs", { params: { date } }),
  save: (body: LineDayOutputRequest): Promise<LineDayOutputRow> => api.put("/line-outputs", body),
  remove: (id: number): Promise<void> => api.delete(`/line-outputs/${id}`),
  getLosses: (from: string, to: string): Promise<LineLoss[]> => api.get("/line-outputs/losses", { params: { from, to } }),
  saveLoss: (body: LossRequest): Promise<LineLoss> => api.post("/line-outputs/losses", body),
  removeLoss: (id: number): Promise<void> => api.delete(`/line-outputs/losses/${id}`),
};
