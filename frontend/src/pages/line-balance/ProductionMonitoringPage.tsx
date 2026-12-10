import { useState, useEffect, useMemo, Fragment } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { 
  Clock, 
  Plus, 
  CheckCircle2, 
  Activity, 
  FileSpreadsheet, 
  Search, 
  ChevronDown, 
  ChevronRight, 
  Edit2, 
  Trash2, 
  Layers, 
  Sliders, 
  TrendingUp, 
  Cpu, 
  ShieldCheck, 
  Gauge, Upload
} from "lucide-react";
import * as XLSX from "xlsx";
import { saveWorkbook, readFromExcel } from "../../utils/excel";
import { ExcelImportDialog } from "../../components/ui/ExcelImportDialog";
import { ProductionDatePicker, type ProductionDay } from "../../components/ui/ProductionDatePicker";
import { flowThroughStations } from "../../features/line-balance/stationFlow";
import { PRODUCTION_TEMPLATE, parseProductionRows } from "../../features/production-logs/productionImport";
import { getErrorMessage } from "../../lib/api";
import { ordersApi, type Order } from "../../features/orders/api";
import { shiftsApi as shiftApi } from "../../features/shifts/api";
import { operatorsApi, type Operator } from "../../features/operators/api";
import { operationsApi, type Operation } from "../../features/operations/api";
import { linesApi, type SewingLine } from "../../features/lines/api";
import { linePlanApi, type LinePlan } from "../../features/line-balance/api";
import { lineDesignApi, type LineDesign } from "../../features/linedesign/api";
import { skillApi, cycleTimeToRating, type SkillAssessment } from "../../features/skill-matrix/api";
import { clampRating } from "../../features/skill-matrix/skillScale";
import { SkillLevelBadge } from "../../components/ui/SkillLevelIcon";
import { bulletinsApi, type OperationBulletin } from "../../features/bulletins/api";
import { pieceProductionApi, type OperatorTimesheet24h, type PieceProductionLog } from "../../features/production-logs/api";
import { RecordPieceModal } from "../../features/production-logs/RecordPieceModal";
import type { Shift } from "../../features/shifts/types";
import { DataCard, DataCardHeader, EmptyState } from "../../components/ui/PremiumUI";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { useMasterDataSubscription } from "../../utils/masterDataEvents";
import { toLocalDateString } from "../../utils/date";
import { loadFailed } from "../../components/common/GlobalErrorToaster";
import { usePolling } from "../../utils/usePolling";
import { bulletinForPlanOrStyle, bulletinOfPlan } from "../../features/bulletins/bulletinChoice";
import { finishedGarmentsForOrder } from "../../features/line-balance/orderProgress";
import { defaultPlannedOrder } from "../../features/line-balance/planSelection";

// 24 Hours array (0 to 23)
const HOURS_24 = Array.from({ length: 24 }, (_, i) => i);

export function ProductionMonitoringPage() {
  const [searchParams] = useSearchParams();
  const paramOrderId = searchParams.get("orderId");
  const paramLineId = searchParams.get("lineId");
  const paramShiftId = searchParams.get("shiftId");
  const paramTab = searchParams.get("tab");

  const [activeTab, setActiveTab] = useState<"24h-timesheet" | "line-monitoring">(
    paramTab === "line-monitoring" ? "line-monitoring" : "24h-timesheet"
  );
  const [selectedDate, setSelectedDate] = useState<string>(() => toLocalDateString());

  // Master data
  const [orders, setOrders] = useState<Order[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [operations, setOperations] = useState<Operation[]>([]);
  const [lines, setLines] = useState<SewingLine[]>([]);
  const [bulletins, setBulletins] = useState<OperationBulletin[]>([]);
  const [skillAssessments, setSkillAssessments] = useState<SkillAssessment[]>([]);
  const [allLinePlans, setAllLinePlans] = useState<LinePlan[]>([]);
  const [loading, setLoading] = useState(true);

  // 24h Timesheet data & Filters
  const [timesheetData, setTimesheetData] = useState<OperatorTimesheet24h[]>([]);
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<PieceProductionLog | null>(null);
  const [preselectedOperatorId, setPreselectedOperatorId] = useState<string>("");
  const [preselectedOperationId, setPreselectedOperationId] = useState<string>("");
  const [preselectedOrderIdForModal, setPreselectedOrderIdForModal] = useState<string>("");
  const [preselectedMachineCode, setPreselectedMachineCode] = useState<string>("");
  const [preselectedTime, setPreselectedTime] = useState<string>("10:00");
  
  // Interactive UI Filters
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedShiftId, setSelectedShiftId] = useState<string>(paramShiftId || "ALL");
  const [selectedLineId, setSelectedLineId] = useState<string>(paramLineId || "ALL");
  const [expandedOperatorIds, setExpandedOperatorIds] = useState<Record<number, boolean>>({});

  // Line monitoring data
  const [selectedOrderId, setSelectedOrderId] = useState<string>(paramOrderId || "");
  const [linePlan, setLinePlan] = useState<LinePlan | null>(null);
  const [allLineDesigns, setAllLineDesigns] = useState<LineDesign[]>([]);

  const currentLiveHour = new Date().getHours();

  // showSpinner=false for background refreshes (window focus, other-tab updates): the full-page
  // spinner unmounts the page, which would close an open RecordPieceModal and lose typed entries.
  // ── Import production runs from Excel: every row is checked first, then all are saved together ──
  const [productionImportOpen, setProductionImportOpen] = useState(false);
  const handleImportProduction = async (file: File) => {
    let rows: Record<string, unknown>[];
    try {
      rows = await readFromExcel<Record<string, unknown>>(file);
    } catch (err) {
      alert(`Could not read the file: ${getErrorMessage(err)}`);
      return;
    }
    try {
      const [ops, opers, ords] = await Promise.all([
        operationsApi.getOperations(), operatorsApi.getOperators(), ordersApi.getOrders(),
      ]);
      const activeOperators = (opers as Operator[]).filter(o => o.active);
      // First pass finds the dates in the file, so runs already recorded on them can be detected
      const firstPass = parseProductionRows(rows, activeOperators, ops as Operation[], ords as Order[], [], selectedDate);
      const existing = (await Promise.all(firstPass.dates.map(d => pieceProductionApi.getLogs(d).catch(() => [])))).flat()
        .map(l => ({ operatorId: l.operatorId, logDate: l.logDate, startTime: l.startTime, endTime: l.endTime, operationId: l.operationId }));
      const { runs, errors } = parseProductionRows(rows, activeOperators, ops as Operation[], ords as Order[], existing, selectedDate);
      if (!errors.ok) {
        alert(`Nothing was imported. Fix these rows and try again:\n\n${errors.summary()}`);
        return;
      }
      if (runs.length === 0) {
        alert("The file has no production rows.");
        return;
      }
      await pieceProductionApi.recordBatch(runs);
      const pieces = runs.reduce((n, r) => n + r.goodQty, 0);
      const dates = [...new Set(runs.map(r => r.logDate))];
      await loadData(false);
      refreshProductionDays();
      alert(`Imported ${runs.length} run${runs.length === 1 ? "" : "s"} (${pieces.toLocaleString()} good pieces) for ${dates.join(", ")}.`
        + (dates.includes(selectedDate) ? "" : "\n\nThe page shows " + selectedDate + "; pick the imported date to see them."));
    } catch (err) {
      alert(`Nothing was imported: ${getErrorMessage(err)}`);
    }
  };

  // Days with production recorded (marked in the date pickers)
  const [productionDays, setProductionDays] = useState<ProductionDay[]>([]);
  const refreshProductionDays = () => pieceProductionApi.getProductionDays().then(setProductionDays).catch(() => {});
  useEffect(() => { refreshProductionDays(); }, []);

  const loadData = async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const [ords, shfts, oprsList, opsList, lns, ts, bulls, skills, plans, designs] = await Promise.all([
        ordersApi.getOrders(),
        shiftApi.getShifts(),
        operatorsApi.getOperators(),
        operationsApi.getOperations(),
        linesApi.getLines().catch(loadFailed([])),
        pieceProductionApi.get24hTimesheet(selectedDate).catch(loadFailed([])),
        bulletinsApi.getBulletins().catch(loadFailed([])),
        skillApi.getCurrentMatrix().catch(loadFailed([])),
        linePlanApi.getAllPlans().catch(loadFailed([])),
        lineDesignApi.getDesigns().catch(loadFailed([])),
      ]);
      setOrders(ords);
      setShifts(shfts.filter(s => s.active));
      setOperators(oprsList);
      setOperations(opsList);
      setLines(lns.filter(l => l.active));
      setTimesheetData(ts);
      setBulletins(bulls);
      setSkillAssessments(skills);
      setAllLinePlans(plans || []);
      setAllLineDesigns(designs || []);

      if (ords.length > 0 && !selectedOrderId) {
        const match = paramOrderId ? ords.find(o => String(o.id) === String(paramOrderId)) : null;
        const targetOrdId = String((match || defaultPlannedOrder(ords, plans || []) || ords[0]).id);
        setSelectedOrderId(targetOrdId);

        const initialPlan = (plans || []).find(p => String(p.orderId) === targetOrdId && (!selectedLineId || selectedLineId === "ALL" || String(p.lineId) === String(selectedLineId)))
          || (plans || []).find(p => String(p.orderId) === targetOrdId)
          || null;
        if (initialPlan) setLinePlan(initialPlan);
      }
    } catch (err) {
      console.error("Failed to load production monitoring data:", err);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  // Auto-subscribe to live master data updates across the entire application
  useMasterDataSubscription(["shift", "line", "operator", "bulletin", "order", "all"], () => loadData(false));

  useEffect(() => {
    loadData();
  }, [selectedDate]);

  // Live timesheet refresh (paused while hidden; stale responses for a previous date are ignored)
  usePolling(async (isCurrent) => {
    const [ts, shfts] = await Promise.all([
      pieceProductionApi.get24hTimesheet(selectedDate),
      shiftApi.getShifts(),
    ]);
    if (!isCurrent()) return;
    setTimesheetData(ts || []);
    setShifts(shfts.filter(s => s.active));
  }, 15000, [selectedDate]);

  useEffect(() => {
    const fetchPlan = async () => {
      if (!selectedOrderId && selectedLineId === "ALL") {
        setLinePlan(null);
        return;
      }
      try {
        let plan: LinePlan | null = null;
        if (selectedOrderId) {
          if (selectedLineId !== "ALL") {
            plan = allLinePlans.find(p => String(p.orderId) === String(selectedOrderId) && String(p.lineId) === String(selectedLineId)) || null;
          }
          if (!plan) {
            plan = await linePlanApi.getPlanForOrder(selectedOrderId);
          }
        }
        if (!plan && selectedLineId !== "ALL") {
          plan = allLinePlans.find(p => String(p.lineId) === String(selectedLineId)) || null;
        }
        setLinePlan(plan);
      } catch (err) {
        console.warn("Failed to fetch plan for order/line:", err);
        setLinePlan(null);
      }
    };
    fetchPlan();
  }, [selectedOrderId, selectedLineId, allLinePlans]);

  // Selected Order & Line Details
  const selectedOrder = useMemo(() => orders.find(o => String(o.id) === String(selectedOrderId)), [orders, selectedOrderId]);
  const selectedLine = useMemo(() => lines.find(l => String(l.id) === String(selectedLineId) || l.lineCode === selectedLineId), [lines, selectedLineId]);

  // Active Line Design matching selected order and line
  const activeLineDesign = useMemo(() => {
    if (!selectedOrderId || allLineDesigns.length === 0) return null;
    return allLineDesigns.find(d => 
      String(d.orderId) === String(selectedOrderId) && 
      (!selectedLineId || selectedLineId === "ALL" || String(d.lineId) === String(selectedLineId))
    ) || allLineDesigns.find(d => String(d.orderId) === String(selectedOrderId)) || null;
  }, [selectedOrderId, selectedLineId, allLineDesigns]);

  // Active Shift for the Line
  const activeShiftObj = useMemo(() => {
    if (linePlan?.shiftId) {
      return shifts.find(s => s.id === linePlan.shiftId) || shifts[0] || null;
    }
    if (selectedShiftId !== "ALL") {
      return shifts.find(s => String(s.id) === selectedShiftId || s.shiftCode === selectedShiftId) || shifts[0] || null;
    }
    return shifts[0] || null;
  }, [shifts, linePlan, selectedShiftId]);

  // ─── Shift & Takt Calculations (Synced with Line Balancing Engine) ───────────
  const grossShiftMins = useMemo(() => {
    if (!activeShiftObj) return 480;
    const [sh = 8, sm = 0] = (activeShiftObj.startTime || "08:00").split(":").map(Number);
    const [eh = 17, em = 0] = (activeShiftObj.endTime || "17:00").split(":").map(Number);
    let mins = (eh * 60 + em) - (sh * 60 + sm);
    if (mins <= 0) mins += 24 * 60;
    return mins;
  }, [activeShiftObj]);

  const breakDurationMins = Number(activeShiftObj?.breakDurationMinutes ?? 60);
  const netWorkingMins = Math.max(60, grossShiftMins - breakDurationMins);
  const shiftHours = netWorkingMins / 60;
  const dailyNetWorkingSecs = netWorkingMins * 60;
  const dailyAvailableTimeSecs = dailyNetWorkingSecs;

  const targetOutput = linePlan?.targetOutput || selectedOrder?.totalQuantity || 834;

  const plannedHourlyTarget = useMemo(() => {
    if (activeLineDesign?.targetHourlyOutput && Number(activeLineDesign.targetHourlyOutput) > 0) {
      return Number(activeLineDesign.targetHourlyOutput);
    }
    if (targetOutput > 0 && shiftHours > 0) {
      return Math.round(targetOutput / shiftHours);
    }
    return 112;
  }, [activeLineDesign, targetOutput, shiftHours]);

  const taktTimeSecs = useMemo(() => {
    if (activeLineDesign?.targetHourlyOutput && Number(activeLineDesign.targetHourlyOutput) > 0) {
      return Math.round((3600 / Number(activeLineDesign.targetHourlyOutput)) * 10) / 10;
    }
    // From the daily target directly, not from the rounded hourly target
    if (targetOutput > 0 && dailyAvailableTimeSecs > 0) {
      return Math.round((dailyAvailableTimeSecs / targetOutput) * 10) / 10;
    }
    if (plannedHourlyTarget > 0) {
      return Math.round((3600 / plannedHourlyTarget) * 10) / 10;
    }
    if (targetOutput > 0 && dailyAvailableTimeSecs > 0) {
      return Math.round((dailyAvailableTimeSecs / targetOutput) * 10) / 10;
    }
    return 32.1;
  }, [plannedHourlyTarget, targetOutput, dailyAvailableTimeSecs]);

  // Delivery countdown metrics for selected order
  const deliveryCountdown = useMemo(() => {
    if (!selectedOrder?.deliveryDate) return { days: 0, formatted: "Not Set", isDueSoon: false };
    const deliv = new Date(selectedOrder.deliveryDate);
    const now = new Date();
    const diffMs = deliv.getTime() - now.getTime();
    const days = Math.max(0, Math.ceil(diffMs / (1000 * 3600 * 24)));
    return {
      days,
      formatted: deliv.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      isDueSoon: days <= 3,
    };
  }, [selectedOrder]);

  // Map of operator IDs to operator entity
  const operatorMap = useMemo(() => {
    const map = new Map<number | string, Operator>();
    operators.forEach(op => {
      map.set(Number(op.id), op);
      map.set(String(op.id), op);
    });
    return map;
  }, [operators]);

  // Helper to determine if an operator is assigned to or belongs to a physical sewing line
  const isOperatorOnLine = (
    row: OperatorTimesheet24h,
    opEntity: Operator | undefined,
    lineObj: SewingLine | undefined,
    allPlans: LinePlan[]
  ): boolean => {
    if (!lineObj) return true;

    const targetLineIdStr = String(lineObj.id);
    const targetLineCode = (lineObj.lineCode || "").toUpperCase().trim();
    const targetLineName = (lineObj.lineName || "").toLowerCase().trim();

    // 1. Check if assigned in any Line Plan for this line
    const plansForLine = allPlans.filter(p =>
      String(p.lineId) === targetLineIdStr ||
      (p.lineCode && p.lineCode.toUpperCase() === targetLineCode)
    );
    if (plansForLine.length > 0) {
      const isAssignedInPlan = plansForLine.some(p =>
        (p.assignments || []).some(a => a.operatorId !== null && a.operatorId !== undefined && String(a.operatorId) === String(row.operatorId))
      );
      if (isAssignedInPlan) return true;

      // Also check if operator has logged production logs on this line's order/line
      const orderIdsForLine = plansForLine.map(p => String(p.orderId));
      if (orderIdsForLine.length > 0 && row.rawLogs && row.rawLogs.length > 0) {
        const hasLogForOrder = row.rawLogs.some(log => 
          (log.orderId && orderIdsForLine.includes(String(log.orderId))) ||
          ((log as any).lineId && String((log as any).lineId) === targetLineIdStr)
        );
        if (hasLogForOrder) return true;
      }

      // If line plans exist for this line, only operators assigned in plan or logged on line belong to this line
      return false;
    }

    // 2. Fallback only if no line plans exist for this line:
    if (opEntity && (opEntity as any).lineId && String((opEntity as any).lineId) === targetLineIdStr) {
      return true;
    }

    const rowDept = (row.department || "").trim().toUpperCase();
    const opDept = (opEntity?.department || "").trim().toUpperCase();
    if (targetLineCode && (rowDept === targetLineCode || opDept === targetLineCode)) return true;
    if (targetLineName && (rowDept.toLowerCase() === targetLineName || opDept.toLowerCase() === targetLineName)) return true;

    return false;
  };

  // Filtered Timesheet Rows
  const filteredTimesheet = useMemo(() => {
    return timesheetData.filter(row => {
      const opEntity = operatorMap.get(row.operatorId);

      if (selectedLineId !== "ALL") {
        const lineObj = lines.find(l => String(l.id) === String(selectedLineId) || l.lineCode === selectedLineId);
        if (!isOperatorOnLine(row, opEntity, lineObj, allLinePlans)) {
          return false;
        }
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = row.operatorName?.toLowerCase().includes(q);
        const matchEmp = row.employeeId?.toLowerCase().includes(q);
        const matchDept = row.department?.toLowerCase().includes(q);
        const matchMachine = row.machineCode?.toLowerCase().includes(q);
        if (!matchName && !matchEmp && !matchDept && !matchMachine) return false;
      }

      return true;
    });
  }, [timesheetData, operatorMap, selectedLineId, searchQuery, lines, allLinePlans]);

  // Map Planned Line Balance Stations from LinePlan
  const plannedStations = useMemo(() => {
    if (!linePlan || !linePlan.assignments || linePlan.assignments.length === 0) return [];
    // The bulletin the plan was built on (by its stations' bulletin lines); only if that can't be found, the style's
    // published bulletin. A second bulletin/draft for the same style must not reshape the stations.
    const styleBulletin = bulletinForPlanOrStyle(bulletins, linePlan, { styleId: selectedOrder?.styleId, styleNo: selectedOrder?.styleNo });

    const grouped: Record<string, {
      stationNum: number;
      bulletinLineId?: string | number | null;
      operationId: number | string;
      operationCode: string;
      operationName: string;
      machineType: string;
      smvSeconds: number;
      wipThreshold?: number;
      operatorIds: (number | string)[];
      isQcCheckpoint?: boolean;
    }> = {};

    (linePlan.assignments || []).forEach(a => {
      const opId = String(a.operationId);
      const bLine = styleBulletin?.lines.find(l => String(l.id) === String(a.bulletinLineId))
        || styleBulletin?.lines.find(l => String(l.operationId) === opId);

      // Stations are keyed by their bulletin sequence; a station that can't be matched gets its own key (by bulletin
      // line / operation) so it never merges into a real station. It is numbered after the known ones below.
      const stnNum = bLine?.sequence ? Number(bLine.sequence) : 0;
      const stnKey = bLine?.sequence ? `stn_${stnNum}` : `unmatched_${a.bulletinLineId ?? "op" + opId}`;

      const op = operations.find(o => String(o.id) === opId);
      const smvVal = Number(bLine?.smv || op?.standardSmv || 0.5);

      if (!grouped[stnKey]) {
        grouped[stnKey] = {
          stationNum: stnNum,
          bulletinLineId: a.bulletinLineId ?? bLine?.id ?? null,
          operationId: a.operationId,
          operationCode: bLine?.operationCode || op?.operationCode || "OP",
          operationName: bLine?.operationName || op?.name || "Operation",
          machineType: bLine?.machineType || op?.machineType || "Single Needle Lockstitch",
          smvSeconds: Math.round(smvVal * 60 * 10) / 10,
          wipThreshold: bLine?.wipThreshold ?? 20,
          operatorIds: a.operatorId ? [a.operatorId] : [],
          isQcCheckpoint: !!a.isQcCheckpoint,
        };
      } else {
        if (a.operatorId && !grouped[stnKey].operatorIds.includes(a.operatorId)) {
          grouped[stnKey].operatorIds.push(a.operatorId);
        }
        if (a.isQcCheckpoint) grouped[stnKey].isQcCheckpoint = true;
      }
    });

    const rows = Object.values(grouped);
    let next = rows.reduce((m, r) => Math.max(m, r.stationNum), 0);
    rows.forEach(r => { if (r.stationNum === 0) r.stationNum = ++next; });
    return rows.sort((a, b) => a.stationNum - b.stationNum);
  }, [linePlan, operations, bulletins, selectedOrder]);

  const totalLineSMVSecs = useMemo(() => plannedStations.reduce((sum, s) => sum + s.smvSeconds, 0), [plannedStations]);
  const totalAllocatedOps = useMemo(() => plannedStations.reduce((sum, s) => sum + Math.max(1, s.operatorIds.length), 0), [plannedStations]);

  const maxStationCycleTime = useMemo(() => {
    if (plannedStations.length === 0) return 0;
    return Math.max(...plannedStations.map(s => s.smvSeconds / Math.max(1, s.operatorIds.length)));
  }, [plannedStations]);

  const plannedEfficiency = useMemo(() => {
    return Number(linePlan?.plannedEfficiency || activeLineDesign?.plannedEfficiency || 85);
  }, [linePlan, activeLineDesign]);

  const lineBalanceEfficiency = useMemo(() => {
    if (activeLineDesign?.lineBalanceEfficiency) return Number(activeLineDesign.lineBalanceEfficiency);
    if (totalAllocatedOps > 0 && maxStationCycleTime > 0) {
      return Math.min(100, Math.round((totalLineSMVSecs / (totalAllocatedOps * maxStationCycleTime)) * 100));
    }
    return 73;
  }, [activeLineDesign, totalAllocatedOps, maxStationCycleTime, totalLineSMVSecs]);

  const designedPitchTimeSecs = useMemo(() => {
    if (activeLineDesign?.designedPitchSecs && Number(activeLineDesign.designedPitchSecs) > 0) {
      return Number(activeLineDesign.designedPitchSecs);
    }
    if (maxStationCycleTime > 0) {
      return Math.round(maxStationCycleTime * 10) / 10;
    }
    return 27.0;
  }, [activeLineDesign, maxStationCycleTime]);

  // ── Is the saved plan's daily target still what the order needs? (delivery date / quantity can change after saving) ──
  const [orderLogs, setOrderLogs] = useState<PieceProductionLog[] | null>(null);
  useEffect(() => {
    setOrderLogs(null);
    if (!selectedOrderId || selectedOrderId === "ALL") return;
    let cancelled = false;
    pieceProductionApi.getLogsByOrder(selectedOrderId)
      .then(logs => { if (!cancelled) setOrderLogs(logs); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedOrderId]);
  // Finished pieces of the order so far (all dates): end-of-line output through the stations in order; stations with
  // nothing recorded don't block the flow (same figure as Planned Lines' "actual output till date")
  const orderGoodSoFar = useMemo(() => {
    if (!orderLogs || !selectedOrderId) return null;
    const ops = [...plannedStations].sort((a, b) => a.stationNum - b.stationNum).map(st => st.operationId);
    return finishedGarmentsForOrder(orderLogs, ops, selectedOrderId, toLocalDateString());
  }, [orderLogs, plannedStations, selectedOrderId]);

  // Timesheet tab "Finished garments" for the selected date: each released line plan's own stations and order (not the
  // order picked on the other tab), summed over the lines in the line filter. The search box doesn't change it.
  const timesheetFinishedGarments = useMemo(() => {
    const plans = allLinePlans.filter(p => p.status === "active" && p.orderId != null &&
      (selectedLineId === "ALL" || String(p.lineId) === String(selectedLineId) || p.lineCode === selectedLineId));
    const dayLogs = timesheetData.flatMap(r => r.rawLogs || []);
    return plans.reduce((sum, p) => {
      const b = bulletinOfPlan(bulletins, p);
      const ops = b
        ? [...(b.lines || [])].sort((x, y) => x.sequence - y.sequence).map(l => l.operationId)
        : [...new Set(p.assignments.map(a => String(a.operationId)))];
      return sum + finishedGarmentsForOrder(dayLogs, ops, p.orderId, "9999-12-31");
    }, 0);
  }, [allLinePlans, selectedLineId, timesheetData, bulletins]);

  const planTargetCheck = useMemo(() => {
    if (!linePlan?.targetOutput || !selectedOrder || orderGoodSoFar === null) return null;
    const due = selectedOrder.plannedCompletionDate || selectedOrder.deliveryDate;
    if (!due) return null;
    const today = toLocalDateString();
    const left = Math.max(0, (selectedOrder.totalQuantity || 0) - orderGoodSoFar);
    if (due < today) return { kind: "overdue" as const, due, left, perDay: 0 };
    const [eh = 17, em = 0] = (activeShiftObj?.endTime || "17:00").split(":").map(Number);
    const now = new Date();
    const shiftOver = now.getHours() * 60 + now.getMinutes() >= eh * 60 + em;
    let days = 0;
    for (const d = new Date(today + "T00:00:00"); toLocalDateString(d) <= due; d.setDate(d.getDate() + 1)) {
      if (d.getDay() === 0) continue; // 6-day week, as in Planned Balancing
      if (toLocalDateString(d) === today && shiftOver) continue;
      days++;
    }
    if (days === 0) return { kind: "overdue" as const, due, left, perDay: 0 };
    const perDay = Math.ceil(left / days);
    const off = perDay > 0 && Math.abs(perDay - linePlan.targetOutput) / perDay > 0.15;
    return off ? { kind: "stale" as const, due, left, perDay } : null;
  }, [linePlan, selectedOrder, orderGoodSoFar, activeShiftObj]);

  // Pieces counted in the station table on this date that were recorded without an order
  const orderlessOnDate = useMemo(() => {
    if (!selectedOrderId || selectedOrderId === "ALL") return { runs: 0, pieces: 0 };
    const ops = new Set(plannedStations.map(st => String(st.operationId)));
    const people = new Set(plannedStations.flatMap(st => st.operatorIds.map(String)));
    let runs = 0, pieces = 0;
    for (const row of timesheetData) {
      if (!people.has(String(row.operatorId))) continue;
      for (const log of row.rawLogs || []) {
        if (!log.orderId && ops.has(String(log.operationId))) { runs++; pieces += log.goodQty || 0; }
      }
    }
    return { runs, pieces };
  }, [timesheetData, plannedStations, selectedOrderId]);

  // Station Execution Matrix with Live Actual Performance from Floor Logs & Flow Precedence
  const stationLiveExecution = useMemo(() => {
    // 1. Sort stations in strict physical sequential order (1 -> 2 -> ... -> N)
    const sorted = [...plannedStations].sort((a, b) => a.stationNum - b.stationNum);

    // 2. Compute raw logs per station
    const rawMap = new Map<number, { good: number; reject: number; workMins: number }>();
    sorted.forEach(st => {
      const opIdStr = String(st.operationId);
      const assignedOpIds = st.operatorIds.map(String);

      let totalGood = 0;
      let totalReject = 0;
      let totalWorkMins = 0;

      timesheetData.forEach(row => {
        if (assignedOpIds.includes(String(row.operatorId)) || assignedOpIds.length === 0) {
          if (row.rawLogs && row.rawLogs.length > 0) {
            row.rawLogs.forEach(log => {
              // What the line did on this date: runs for this order and runs recorded without an order count;
              // runs recorded against a different order don't (so nothing is counted for two orders)
              const logForOrder = !selectedOrderId || selectedOrderId === "ALL" || !log.orderId || String(log.orderId) === String(selectedOrderId);
              if (logForOrder && (String(log.operationId) === opIdStr || (!log.operationId && row.department === st.operationName))) {
                totalGood += log.goodQty || 0;
                totalReject += log.rejectQty || 0;
                totalWorkMins += Number(log.actualTimeMinutes || 0);
              }
            });
          } else if ((row.totalGood || 0) > 0 || (row.totalCompleted || 0) > 0) {
            totalGood += row.totalGood || row.totalCompleted || 0;
            totalReject += row.totalReject || 0;
            totalWorkMins += Number(row.totalWorkMinutes || 0);
          }
        }
      });
      rawMap.set(st.stationNum, { good: totalGood, reject: totalReject, workMins: totalWorkMins });
    });

    // 3. Flow through the line; stations with no records at all are "not recorded", not blockages
    const flow = flowThroughStations(sorted.map(st => (rawMap.get(st.stationNum) || { good: 0 }).good));
    const stationExecutionResults = [];

    for (let idx = 0; idx < sorted.length; idx++) {
      const st = sorted[idx];
      const opIdStr = String(st.operationId);
      const raw = rawMap.get(st.stationNum) || { good: 0, reject: 0, workMins: 0 };
      const boundedGood = flow.good[idx];
      const queueWip = flow.wip[idx];
      const outputNotRecorded = flow.notRecorded[idx];

      const allocatedOps = Math.max(1, st.operatorIds.length);
      const plannedCycleSecs = st.smvSeconds / allocatedOps;
      const plannedCapacityPerHour = plannedCycleSecs > 0 ? Math.round(3600 / plannedCycleSecs) : 0;

      const actualCycleSecs = (boundedGood > 0 && raw.workMins > 0)
        ? (raw.workMins * 60) / boundedGood
        : 0;

      const wipThreshold = Number((st as any).wipThreshold) >= 0 ? Number((st as any).wipThreshold) : 20;
      const isCycleBottleneck = (actualCycleSecs > 0 && actualCycleSecs > taktTimeSecs) || (plannedCycleSecs > taktTimeSecs);
      const isWipBottleneck = (queueWip || 0) > wipThreshold;
      const isBottleneck = isCycleBottleneck || isWipBottleneck;

      const operatorDetails = st.operatorIds.map(id => {
        const op = operators.find(o => String(o.id) === String(id));
        const assessment = skillAssessments.find(a => String(a.operatorId) === String(id) && String(a.operationId) === opIdStr);
        let rating: number | null = assessment?.rating ? clampRating(assessment.rating) : null;
        if (assessment?.cycleTimeSeconds && assessment.cycleTimeSeconds > 0) {
          const targetOp = operations.find(o => String(o.id) === opIdStr);
          rating = cycleTimeToRating(assessment.cycleTimeSeconds, targetOp?.name, targetOp?.standardSmv);
        }
        return {
          id,
          name: op?.name || `Op #${id}`,
          empId: op?.employeeId || "EMP",
          rating,
        };
      });

      stationExecutionResults.push({
        ...st,
        allocatedOps,
        plannedCycleSecs,
        plannedCapacityPerHour,
        totalGood: boundedGood,
        outputNotRecorded,
        rawGood: raw.good,
        queueWip,
        wipThreshold,
        totalReject: raw.reject,
        actualCycleSecs,
        isCycleBottleneck,
        isWipBottleneck,
        isBottleneck,
        operatorDetails,
      });
    }

    return stationExecutionResults;
  }, [plannedStations, timesheetData, operators, skillAssessments, taktTimeSecs, operations]);

  // End-Line Throughput Output (Theory of Constraints minimum completed pieces)
  const endLineOutput = useMemo(() => {
    if (stationLiveExecution.length > 0) {
      const outputs = stationLiveExecution.map(s => s.totalGood).filter(g => g > 0);
      if (outputs.length > 0) {
        return Math.min(...outputs);
      }
    }
    const completedList = filteredTimesheet.map(t => t.totalGood || 0).filter(g => g > 0);
    if (completedList.length > 0) {
      return Math.min(...completedList);
    }
    return 0;
  }, [stationLiveExecution, filteredTimesheet]);

  const remainingShiftBalance = Math.max(0, targetOutput - endLineOutput);

  // Hour columns: only the hours covered by the Shift Master (one shift, or every active shift for "All Shifts")
  const displayedHours = useMemo(() => {
    const hoursOfShift = (shift: Shift): number[] => {
      const [sh = 8] = (shift.startTime || "08:00").split(":").map(Number);
      const [eh = 17, em = 0] = (shift.endTime || "17:00").split(":").map(Number);
      const endH = em > 0 ? (eh + 1) % 24 : eh; // a shift ending 17:30 still uses the 17:00 hour
      const hrs: number[] = [];
      if (sh < endH) {
        for (let h = sh; h < endH; h++) hrs.push(h);
      } else {
        for (let h = sh; h < 24; h++) hrs.push(h); // overnight shift
        for (let h = 0; h < endH; h++) hrs.push(h);
      }
      return hrs;
    };

    if (selectedShiftId !== "ALL") {
      const selectedShiftObj = shifts.find(s => String(s.id) === selectedShiftId || s.shiftCode === selectedShiftId);
      if (selectedShiftObj) return hoursOfShift(selectedShiftObj);
    }
    // All shifts: their hours in shift-start order, each hour once; hours no shift covers are not shown
    const ordered = [...shifts].sort((a, b) => (a.startTime || "").localeCompare(b.startTime || ""));
    const hrs: number[] = [];
    for (const shift of ordered) {
      for (const h of hoursOfShift(shift)) if (!hrs.includes(h)) hrs.push(h);
    }
    return hrs;
  }, [shifts, selectedShiftId]);

  // Dynamic Shift Bands Super-Headers
  const shiftBands = useMemo(() => {
    if (displayedHours.length === 0) return [];

    const getShiftForHour = (hour: number) => {
      for (const s of shifts) {
        const [sh = 0] = (s.startTime || "08:00").split(":").map(Number);
        const [eh = 0, em = 0] = (s.endTime || "17:00").split(":").map(Number);
        const endHourWithMinutes = em > 0 ? (eh + 1) % 24 : eh;
        if (sh <= endHourWithMinutes) {
          if (hour >= sh && hour < endHourWithMinutes) return s;
        } else {
          if (hour >= sh || hour < endHourWithMinutes) return s;
        }
      }
      return null;
    };

    const bands: { title: string; subTitle: string; colSpan: number; colorClass: string }[] = [];
    let currentShift: Shift | null = null;
    let currentStartHour = displayedHours[0];
    let currentCount = 0;

    for (let idx = 0; idx < displayedHours.length; idx++) {
      const h = displayedHours[idx];
      const matchedShift = getShiftForHour(h);
      const isSameShift = matchedShift && currentShift && (matchedShift.id === currentShift.id);

      if (idx === 0 || isSameShift) {
        if (idx === 0) {
          currentShift = matchedShift;
          currentStartHour = h;
        }
        currentCount++;
      } else {
        const startStr = `${String(currentStartHour).padStart(2, "0")}:00`;
        const endH = (displayedHours[idx - 1] + 1) % 24;
        const endStr = `${String(endH).padStart(2, "0")}:00`;

        const isNight = currentShift?.shiftCode?.includes("C") || currentShift?.shiftName?.toLowerCase().includes("night") || currentStartHour >= 23 || currentStartHour < 7;
        const isEvening = currentShift?.shiftCode?.includes("B") || currentShift?.shiftName?.toLowerCase().includes("evening") || (currentStartHour >= 15 && currentStartHour < 23);

        const colorClass = isNight
          ? "bg-indigo-500/10 text-indigo-950 border-l border-[#E6DDCE]"
          : isEvening
            ? "bg-amber-500/10 text-amber-950 border-l border-[#E6DDCE]"
            : "bg-emerald-500/10 text-emerald-950 border-l border-[#E6DDCE]";

        bands.push({
          title: currentShift ? currentShift.shiftName : "General Hours",
          subTitle: currentShift ? `${currentShift.startTime.slice(0, 5)} – ${currentShift.endTime.slice(0, 5)}` : `${startStr} – ${endStr}`,
          colSpan: currentCount,
          colorClass
        });

        currentShift = matchedShift;
        currentStartHour = h;
        currentCount = 1;
      }
    }

    if (currentCount > 0) {
      const startStr = `${String(currentStartHour).padStart(2, "0")}:00`;
      const lastHour = displayedHours[displayedHours.length - 1];
      const endH = (lastHour + 1) % 24;
      const endStr = `${String(endH).padStart(2, "0")}:00`;

      const isNight = currentShift?.shiftCode?.includes("C") || currentShift?.shiftName?.toLowerCase().includes("night") || currentStartHour >= 23 || currentStartHour < 7;
      const isEvening = currentShift?.shiftCode?.includes("B") || currentShift?.shiftName?.toLowerCase().includes("evening") || (currentStartHour >= 15 && currentStartHour < 23);

      const colorClass = isNight
        ? "bg-indigo-500/10 text-indigo-950 border-l border-[#E6DDCE]"
        : isEvening
          ? "bg-amber-500/10 text-amber-950 border-l border-[#E6DDCE]"
          : "bg-emerald-500/10 text-emerald-950 border-l border-[#E6DDCE]";

      bands.push({
        title: currentShift ? currentShift.shiftName : "General Hours",
        subTitle: currentShift ? `${currentShift.startTime.slice(0, 5)} – ${currentShift.endTime.slice(0, 5)}` : `${startStr} – ${endStr}`,
        colSpan: currentCount,
        colorClass
      });
    }

    return bands;
  }, [displayedHours, shifts]);



  // 24h Timesheet Industrial Engineering Aggregates (calculated from filtered rows)
  const kpis24h = useMemo(() => {
    let totalTarget = 0;
    let totalOperationCompleted = 0;
    let totalOperationGood = 0;
    let totalReject = 0;
    let totalWorkMins = 0;
    let totalEarnedMins = 0;

    filteredTimesheet.forEach(row => {
      totalTarget += row.totalTarget || 0;
      totalOperationCompleted += row.totalCompleted || 0;
      totalOperationGood += row.totalGood || 0;
      totalReject += row.totalReject || 0;
      totalWorkMins += Number(row.totalWorkMinutes || 0);
      totalEarnedMins += Number(row.totalEarnedMinutes || 0);
    });

    // In progressive sewing line operations (Theory of Constraints / Line Balancing),
    // line finished output is governed by the flow-bounded End-Line station good output.
    // The sum across all operators is the Total Operation Passes / Strokes.
    const finishedGarments = timesheetFinishedGarments;

    const goodFinishedGarments = finishedGarments;

    const efficiency = totalWorkMins > 0 ? ((totalEarnedMins / totalWorkMins) * 100).toFixed(1) : "0.0";
    const qualityRate = totalOperationCompleted > 0 ? ((totalOperationGood / totalOperationCompleted) * 100).toFixed(1) : "100.0";
    const defectDhu = totalOperationGood > 0 ? ((totalReject / (totalOperationGood + totalReject)) * 100).toFixed(2) : "0.00";

    return {
      totalTarget,
      totalOperationCompleted,
      totalOperationGood,
      finishedGarments,
      goodFinishedGarments,
      totalReject,
      totalWorkMins: totalWorkMins.toFixed(1),
      totalEarnedMins: totalEarnedMins.toFixed(1),
      efficiency,
      qualityRate,
      defectDhu,
      activeOperatorsCount: filteredTimesheet.filter(t => t.totalCompleted > 0).length,
      totalOperatorsCount: filteredTimesheet.length,
    };
  }, [filteredTimesheet, timesheetFinishedGarments]);

  // Hourly Totals Matrix Calculation (Footer Row) calculated from filtered rows
  const hourlyTotals = useMemo(() => {
    const totals: Record<number, { good: number; reject: number; completed: number; workMins: number; earnedMins: number }> = {};
    
    HOURS_24.forEach(h => {
      totals[h] = { good: 0, reject: 0, completed: 0, workMins: 0, earnedMins: 0 };
    });

    filteredTimesheet.forEach(row => {
      HOURS_24.forEach(h => {
        const slot = row.hourlySlots?.[h];
        if (slot) {
          totals[h].good += slot.goodQty || 0;
          totals[h].reject += slot.rejectQty || 0;
          totals[h].completed += slot.completedQty || 0;
          totals[h].workMins += Number(slot.workMinutes || 0);
          totals[h].earnedMins += Number(slot.earnedMinutes || 0);
        }
      });
    });

    return totals;
  }, [filteredTimesheet]);

  // Quick cell click to log piece output
  const handleQuickCellClick = (operatorId: number, hour: number) => {
    const assignedStation = plannedStations.find(s => s.operatorIds.map(String).includes(String(operatorId)));

    setEditingLog(null);
    setPreselectedOperatorId(String(operatorId));
    setPreselectedOperationId(assignedStation ? String(assignedStation.operationId) : "");
    setPreselectedOrderIdForModal(selectedOrderId || "");
    setPreselectedMachineCode(assignedStation ? assignedStation.machineType : "");
    setPreselectedTime(`${String(hour).padStart(2, "0")}:00`);
    setIsRecordModalOpen(true);
  };

  const handleEditPieceLog = (logItem: PieceProductionLog) => {
    setEditingLog(logItem);
    setIsRecordModalOpen(true);
  };

  const handleDeletePieceLog = async (id: number) => {
    if (!window.confirm("Are you sure you want to delete this piece production log?")) return;
    try {
      await pieceProductionApi.deleteLog(id);
      setIsRecordModalOpen(false);
      setEditingLog(null);
      loadData();
    } catch (err) {
      console.error("Failed to delete piece production log:", err);
      alert(getErrorMessage(err, "Failed to delete the production run."));
    }
  };

  const toggleRowExpansion = (operatorId: number) => {
    setExpandedOperatorIds(prev => ({
      ...prev,
      [operatorId]: !prev[operatorId]
    }));
  };

  // Export 24h Timesheet to Excel
  const handleExport24hExcel = () => {
    if (filteredTimesheet.length === 0) return;

    const rows = filteredTimesheet.map(row => {
      const op = operatorMap.get(row.operatorId);
      const rowObj: Record<string, any> = {
        "Emp ID": row.employeeId,
        "Operator Name": row.operatorName,
        "Role": op?.role || "OPERATOR",
        "Department / Line": row.department,
        "Total Target": row.totalTarget || 0,
        "Total Completed": row.totalCompleted || 0,
        "Total Good": row.totalGood || 0,
        "Total Rework": row.totalReject || 0,
        "Work Minutes": row.totalWorkMinutes || 0,
        "Earned Minutes": row.totalEarnedMinutes || 0,
        "Pass %": row.totalCompleted > 0 ? `${((row.totalGood / row.totalCompleted) * 100).toFixed(1)}%` : "—",
      };

      displayedHours.forEach(h => {
        const slot = row.hourlySlots?.[h];
        rowObj[`${String(h).padStart(2, "0")}:00`] = slot && slot.completedQty > 0
          ? `${slot.goodQty} ok${slot.rejectQty > 0 ? ` (-${slot.rejectQty})` : ""}`
          : "—";
      });

      return rowObj;
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, `Timesheet_${selectedDate}`);
    void saveWorkbook(workbook, `Production_Monitoring_Timesheet_${selectedDate}.xlsx`);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px] bg-slate-50">
        <div className="flex flex-col items-center gap-3 text-slate-500">
          <Activity className="w-8 h-8 animate-spin text-emerald-600" />
          <span className="text-xs font-semibold">Loading production monitoring & line balance data…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 w-full max-w-[1600px] mx-auto p-4 sm:p-6 lg:p-8">
      {/* ── Header & Module Switcher ──────────────────────────────── */}
      <div className="bg-white rounded-2xl border border-[#E6DDCE] p-5 sm:p-6 shadow-[0_1px_3px_rgba(34,25,18,0.05)] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#9C5B3C] shrink-0">
              Live Production Governance
            </span>
            <span className="text-[#E6DDCE] hidden sm:inline">/</span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
              Live Line-Balancing Integrated
            </span>
          </div>

          <h1 className="text-xl sm:text-2xl font-black text-[#221912] tracking-tight">
            Production Monitoring &amp; Hourly Pitch Board
          </h1>
        </div>

        {/* Global Action Bar */}
        <div className="flex items-center gap-2.5 shrink-0 flex-wrap sm:flex-nowrap">
          <Link
            to={`/line-balance?orderId=${selectedOrderId || ""}&lineId=${selectedLineId !== "ALL" ? selectedLineId : ""}&shiftId=${selectedShiftId !== "ALL" ? selectedShiftId : ""}`}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#8C7E6E] hover:text-[#221912] bg-white hover:bg-[#FAF8F5] border border-[#E6DDCE] rounded-xl shadow-2xs transition-colors cursor-pointer shrink-0"
            title="Open this plan in Planned Lines & Balancing to adjust allocations & Takt Time"
          >
            <Sliders className="w-3.5 h-3.5 text-[#9C5B3C]" />
            <span className="whitespace-nowrap">Edit in Line Balancing</span>
          </Link>

          <button
            type="button"
            onClick={() => setProductionImportOpen(true)}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#8C7E6E] hover:text-[#221912] bg-white hover:bg-[#FAF8F5] border border-[#E6DDCE] rounded-xl shadow-2xs transition-colors cursor-pointer shrink-0"
            title="Import piece runs (production) from Excel"
          >
            <Upload className="w-3.5 h-3.5 text-[#9C5B3C]" />
            <span className="whitespace-nowrap">Import Production</span>
          </button>
          <ExcelImportDialog
            isOpen={productionImportOpen}
            onClose={() => setProductionImportOpen(false)}
            title="Import Production Runs"
            template={PRODUCTION_TEMPLATE}
            onImport={handleImportProduction}
          />

          <button
            type="button"
            onClick={handleExport24hExcel}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#8C7E6E] hover:text-[#221912] bg-white hover:bg-[#FAF8F5] border border-[#E6DDCE] rounded-xl shadow-2xs transition-colors cursor-pointer shrink-0"
            title="Export full timesheet data to Excel"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span className="whitespace-nowrap">Export Timesheet</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingLog(null);
              setPreselectedOperatorId(operators.length > 0 ? String(operators[0].id) : "");
              setPreselectedOperationId("");
              setPreselectedOrderIdForModal(selectedOrderId || "");
              setPreselectedMachineCode("");
              setIsRecordModalOpen(true);
            }}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 bg-[#9C5B3C] hover:bg-[#854B2F] text-white rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="whitespace-nowrap">Log Piece Run</span>
          </button>
        </div>
      </div>

      {/* ── Navigation Tabs ────────────────────────────────────────── */}
      <div className="bg-[#EFE9DF] p-1.5 rounded-2xl border border-[#E0D5C5] inline-flex items-center gap-2 shadow-xs">
        <button
          type="button"
          onClick={() => setActiveTab("24h-timesheet")}
          className={`flex items-center gap-2.5 px-5 py-2.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
            activeTab === "24h-timesheet"
              ? "bg-white text-[#9C5B3C] border border-[#E6DDCE] shadow-md shadow-[#9C5B3C]/10"
              : "text-[#4A3E35] hover:text-[#221912] hover:bg-white/60"
          }`}
        >
          <Clock className={`w-4 h-4 ${activeTab === "24h-timesheet" ? "text-[#9C5B3C]" : "text-[#7C6E5E]"}`} />
          <span className="tracking-wide">Hourly Operator Timesheet</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("line-monitoring")}
          className={`flex items-center gap-2.5 px-5 py-2.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
            activeTab === "line-monitoring"
              ? "bg-white text-[#9C5B3C] border border-[#E6DDCE] shadow-md shadow-[#9C5B3C]/10"
              : "text-[#4A3E35] hover:text-[#221912] hover:bg-white/60"
          }`}
        >
          <Gauge className={`w-4 h-4 ${activeTab === "line-monitoring" ? "text-[#9C5B3C]" : "text-[#7C6E5E]"}`} />
          <span className="tracking-wide">Live Line Balancing &amp; Execution Monitor</span>
          {linePlan && (
            <span
              className={`text-[10.5px] font-mono px-2 py-0.5 rounded-md font-bold border ${
                activeTab === "line-monitoring"
                  ? "bg-[#FAF7F2] text-[#9C5B3C] border-[#E6DDCE]"
                  : "bg-emerald-100 text-emerald-800 border-emerald-300"
              }`}
            >
              Plan #{linePlan.id}
            </span>
          )}
        </button>
      </div>

      {/* ══════════════════════════════════════════════════════════════ */}
      {/* TAB 1: 24-HOUR OPERATOR TIMESHEET                            */}
      {/* ══════════════════════════════════════════════════════════════ */}
      {activeTab === "24h-timesheet" && (
        <div className="space-y-6">
          {/* Filter Toolbar & Date Navigation */}
          <div className="bg-[#FDFBF7] border border-[#E6DDCE] rounded-2xl p-4 sm:p-5 shadow-[0_1px_3px_rgba(34,25,18,0.05)] flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
            {/* Left Controls: Date Picker + Shift Filter + Line Filter */}
            <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
              {/* Date */}
              <div className="shrink-0">
                <ProductionDatePicker value={selectedDate} onChange={setSelectedDate} productionDays={productionDays} />
              </div>

              {/* Shift Filter */}
              <div className="w-56 shrink-0">
                <CustomSelect
                  value={selectedShiftId}
                  onChange={val => setSelectedShiftId(val)}
                  options={[
                    { value: "ALL", label: "All Shifts" },
                    ...shifts.map(s => ({
                      value: String(s.id),
                      label: `${s.shiftName} (${s.startTime.slice(0, 5)}–${s.endTime.slice(0, 5)})`
                    }))
                  ]}
                  size="md"
                />
              </div>

              {/* Line Filter */}
              <div className="w-56 shrink-0">
                <CustomSelect
                  value={selectedLineId}
                  onChange={val => setSelectedLineId(val)}
                  options={[
                    { value: "ALL", label: "All Physical Lines" },
                    ...lines.map(l => ({
                      value: String(l.id),
                      label: `${l.lineCode} · ${l.lineName}`
                    }))
                  ]}
                  size="md"
                />
              </div>
            </div>

            {/* Right Controls: Search Box */}
            <div className="flex items-center gap-2.5 w-full xl:w-auto">
              <div className="relative w-full sm:w-64 min-w-[200px]">
                <Search className="w-4 h-4 text-[#8C7E6E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search operator, EMP ID, line..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-white border border-[#E6DDCE] rounded-xl text-xs font-medium text-[#221912] focus:outline-none focus:border-[#9C5B3C] shadow-2xs placeholder:text-[#8C7E6E]"
                />
              </div>
            </div>
          </div>

          {/* 24h KPI Banner */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
            {/* 1. Active Operators */}
            <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#8C7E6E]">Active Operators</p>
              <p className="text-2xl font-black text-[#221912] font-mono mt-1">
                {kpis24h.activeOperatorsCount} <span className="text-xs text-[#8C7E6E] font-normal">/ {kpis24h.totalOperatorsCount}</span>
              </p>
              <p className="text-[10px] text-[#8C7E6E] mt-0.5 font-medium">
                {selectedLineId !== "ALL" ? "Assigned on Line" : "Floor Active"}
              </p>
            </div>

            {/* 2. Finished Garments */}
            <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs" title={`Finished Garments: ${kpis24h.finishedGarments} completed pieces delivered by the line.`}>
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#9C5B3C]">Finished Garments</p>
              <p className="text-2xl font-black text-[#221912] font-mono mt-1">
                {kpis24h.finishedGarments.toLocaleString()} <span className="text-[11px] font-normal text-[#8C7E6E] font-sans">pcs</span>
              </p>
              <p className="text-[10px] text-[#9C5B3C] mt-0.5 font-medium">End-Line Completed</p>
            </div>

            {/* 3. Good Pieces */}
            <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#77876F]">Good Pieces</p>
              <p className="text-2xl font-black text-[#77876F] font-mono mt-1">
                {kpis24h.goodFinishedGarments.toLocaleString()} <span className="text-[11px] font-normal text-[#77876F] font-sans">pcs</span>
              </p>
              <p className="text-[10px] text-[#77876F] mt-0.5 font-medium">Good Quality Units</p>
            </div>

            {/* 4. Total Operation Passes */}
            <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs" title="Total operations performed across all workstation steps combined">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-700">Operation Passes</p>
              <p className="text-2xl font-black text-slate-900 font-mono mt-1">
                {kpis24h.totalOperationCompleted.toLocaleString()} <span className="text-[11px] font-normal text-slate-500 font-sans">ops</span>
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5 font-medium">All Station Strokes</p>
            </div>

            {/* 5. Pass Percentage */}
            <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">Pass Percentage</p>
              <p className="text-2xl font-black text-emerald-700 font-mono mt-1">{kpis24h.qualityRate}%</p>
              <p className="text-[10px] text-emerald-600 mt-0.5 font-medium">{kpis24h.totalReject} rework</p>
            </div>

            {/* 6. Defect Rate */}
            <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-rose-600">Defect Rate (DHU)</p>
              <p className="text-2xl font-black text-rose-600 font-mono mt-1">{kpis24h.defectDhu}%</p>
              <p className="text-[10px] text-rose-500 mt-0.5 font-medium">Defects / 100 units</p>
            </div>
          </div>

          {/* Hourly timesheet: one column per hour of the Shift Master */}
          <DataCard noPad>
            {displayedHours.length === 0 && (
              <div role="status" className="px-5 py-3 border-b border-[#F0EAE0] bg-amber-50 text-[11.5px] text-amber-900">
                No active shifts in the Shift Master, so there are no hour columns.{" "}
                <Link to="/settings/shifts" className="font-bold underline">Add a shift</Link> to see hourly production.
              </div>
            )}
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse text-xs" style={{ minWidth: "1200px" }}>
                <thead>
                  {/* Super Header: Shift Windows */}
                  <tr className="border-b border-[#E6DDCE] select-none text-left">
                    <th className="p-3 bg-[#F6F1E8] text-[11px] font-extrabold uppercase text-[#221912] sticky left-0 z-20 shadow-[1px_0_0_#E6DDCE]">
                      Operator
                    </th>
                    {shiftBands.map((band, bIdx) => (
                      <th
                        key={bIdx}
                        colSpan={band.colSpan}
                        className={`p-2.5 text-center font-bold text-xs border-r border-[#E6DDCE] ${band.colorClass}`}
                      >
                        <div className="flex items-center justify-center gap-2">
                          <span className="font-extrabold uppercase tracking-wider text-[11px]">{band.title}</span>
                          <span className="text-[10px] font-mono opacity-80">({band.subTitle})</span>
                        </div>
                      </th>
                    ))}
                    <th colSpan={5} className="p-3 bg-[#F6F1E8] text-center font-extrabold text-xs uppercase text-[#221912] border-l-2 border-[#E6DDCE]">
                      Daily Summary
                    </th>
                  </tr>

                  {/* Sub Header: Individual Hourly Columns */}
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase font-bold tracking-wider text-slate-500 select-none">
                    <th className="p-3 w-56 sticky left-0 z-20 bg-slate-50 shadow-[1px_0_0_#E6DDCE]">Operator Name / Role</th>
                    {displayedHours.map(h => {
                      const isLive = h === currentLiveHour;
                      return (
                        <th
                          key={h}
                          className={`p-2 text-center font-mono border-l border-slate-200 ${
                            isLive ? "bg-emerald-100/60 text-emerald-900 font-black ring-1 ring-emerald-400" : ""
                          }`}
                        >
                          <div className="flex flex-col items-center">
                            <span>{String(h).padStart(2, "0")}:00</span>
                            {isLive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mt-0.5" />}
                          </div>
                        </th>
                      );
                    })}
                    <th className="p-3 w-20 text-center border-l-2 border-slate-200 font-mono">Total</th>
                    <th className="p-3 w-16 text-center text-emerald-700 font-mono">Good</th>
                    <th className="p-3 w-16 text-center text-rose-600 font-mono">Rej</th>
                    <th className="p-3 w-20 text-center font-mono">Work(m)</th>
                    <th className="p-3 w-24 text-center font-mono text-emerald-800 font-extrabold">Pass %</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredTimesheet.length === 0 ? (
                    <tr>
                      <td colSpan={displayedHours.length + 6} className="p-12 text-center text-slate-400 italic">
                        No operator production records found for {selectedDate}.
                      </td>
                    </tr>
                  ) : (
                    filteredTimesheet.map(row => {
                      const isExpanded = !!expandedOperatorIds[row.operatorId];
                      const opEntity = operatorMap.get(row.operatorId);
                      const hasProduction = row.totalCompleted > 0;
                      const operatorLogs = row.rawLogs || [];

                      const renderedHourCells: React.ReactNode[] = [];
                      let skipUntilHourIndex = -1;

                      for (let i = 0; i < displayedHours.length; i++) {
                        const h = displayedHours[i];
                        if (i <= skipUntilHourIndex) continue;

                        const matchingLogs = operatorLogs.filter(r => {
                          const [sh = 0] = (r.startTime || "").split(":").map(Number);
                          return sh === h || r.hourSlot === h;
                        });

                        if (matchingLogs.length === 1) {
                          const matchingRun = matchingLogs[0];
                          const [sh = 0, sm = 0] = (matchingRun.startTime || "").split(":").map(Number);
                          const [eh = 0, em = 0] = (matchingRun.endTime || "").split(":").map(Number);
                          const startDec = sh + sm / 60;
                          let endDec = eh + em / 60;
                          if (endDec < startDec) endDec += 24;
                          
                          let spanCount = 1;
                          for (let j = i + 1; j < displayedHours.length; j++) {
                            let nextH = displayedHours[j];
                            if (nextH < startDec) nextH += 24;
                            if (nextH < endDec) {
                              spanCount++;
                            } else {
                              break;
                            }
                          }

                          if (spanCount > 1) {
                            skipUntilHourIndex = i + spanCount - 1;
                            renderedHourCells.push(
                              <td
                                key={`span-${row.operatorId}-${h}`}
                                colSpan={spanCount}
                                onClick={() => handleEditPieceLog(matchingRun)}
                                className="p-1.5 border-l border-slate-100 transition-all cursor-pointer bg-slate-50/50 hover:bg-slate-100"
                              >
                                <div className="flex items-center justify-between px-2.5 py-1.5 bg-white border border-[#9C5B3C]/50 rounded-xl shadow-2xs w-full min-h-[38px] hover:border-[#9C5B3C] transition-all">
                                  <div className="flex items-center gap-2 truncate text-left">
                                    <span className="px-1.5 py-0.5 rounded bg-[#F6F1E8] text-[#9C5B3C] font-bold text-[9px] uppercase tracking-wider shrink-0 font-mono border border-[#E6DDCE]">
                                      {spanCount}h Run
                                    </span>
                                    <div className="truncate">
                                      <span className="font-extrabold text-[#221912] text-xs truncate mr-1.5">
                                        {matchingRun.operationName || "Sewing"}
                                      </span>
                                      <span className="text-[10px] text-[#8C7E6E] font-mono font-medium">
                                        ({matchingRun.startTime.slice(0,5)}–{matchingRun.endTime.slice(0,5)} · {matchingRun.actualTimeMinutes}m)
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0 pl-2">
                                    <span className="font-extrabold text-emerald-700 text-xs font-mono">{matchingRun.goodQty}</span>
                                    {(() => {
                                      const runTotal = matchingRun.goodQty + (matchingRun.rejectQty || 0);
                                      const runPass = runTotal > 0 ? Number(((matchingRun.goodQty / runTotal) * 100).toFixed(1)) : 100;
                                      return (
                                        <span className={`px-1.5 py-0.5 rounded font-mono font-bold text-[9.5px] border ${
                                          runPass >= 95 ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200"
                                        }`}>
                                          {runPass}%
                                        </span>
                                      );
                                    })()}
                                  </div>
                                </div>
                              </td>
                            );
                          } else {
                            renderedHourCells.push(
                              <td
                                key={`single-${row.operatorId}-${h}`}
                                onClick={() => handleEditPieceLog(matchingRun)}
                                className="p-1.5 text-center border-l border-slate-100 transition-all cursor-pointer bg-slate-50/30 hover:bg-slate-100"
                              >
                                <div className="inline-flex flex-col items-center justify-center p-1 bg-white border border-emerald-200/90 rounded-lg shadow-2xs w-full min-h-[38px] hover:border-emerald-500 transition-all">
                                  <div className="flex items-center gap-1 font-mono">
                                    <span className="font-extrabold text-slate-900 text-xs">{matchingRun.goodQty}</span>
                                    {matchingRun.rejectQty > 0 && (
                                      <span className="px-1 py-0.2 bg-rose-100 text-rose-700 rounded text-[8.5px] font-bold">
                                        -{matchingRun.rejectQty}
                                      </span>
                                    )}
                                  </div>
                                  {(() => {
                                    const runTotal = matchingRun.goodQty + (matchingRun.rejectQty || 0);
                                    const runPass = runTotal > 0 ? Number(((matchingRun.goodQty / runTotal) * 100).toFixed(1)) : 100;
                                    return (
                                      <span className={`text-[9px] font-bold font-mono ${runPass >= 95 ? "text-emerald-700" : "text-amber-700"}`}>
                                        {runPass}%
                                      </span>
                                    );
                                  })()}
                                </div>
                              </td>
                            );
                          }
                        } else if (matchingLogs.length > 1) {
                          const totalGood = matchingLogs.reduce((acc, l) => acc + (l.goodQty || 0), 0);
                          const totalRej = matchingLogs.reduce((acc, l) => acc + (l.rejectQty || 0), 0);
                          renderedHourCells.push(
                            <td
                              key={`multi-${row.operatorId}-${h}`}
                              onClick={() => handleEditPieceLog(matchingLogs[0])}
                              className="p-1.5 text-center border-l border-slate-100 transition-all cursor-pointer bg-amber-50/30 hover:bg-amber-50"
                            >
                              <div className="inline-flex flex-col items-center justify-center p-1 bg-white border border-amber-300 rounded-lg shadow-2xs w-full min-h-[38px] hover:border-amber-500 transition-all">
                                <div className="flex items-center gap-1 font-mono">
                                  <span className="font-extrabold text-emerald-700 text-xs">{totalGood}</span>
                                  {totalRej > 0 && (
                                    <span className="px-1 py-0.2 bg-rose-100 text-rose-700 rounded text-[8.5px] font-bold">
                                      -{totalRej}
                                    </span>
                                  )}
                                </div>
                                <span className="text-[8.5px] font-bold text-amber-800 font-mono">
                                  {matchingLogs.length} runs · {(() => {
                                    const tot = totalGood + totalRej;
                                    return tot > 0 ? Number(((totalGood / tot) * 100).toFixed(1)) : 100;
                                  })()}% pass
                                </span>
                              </div>
                            </td>
                          );
                        } else {
                          const slot = row.hourlySlots?.[h];
                          const hasSlotData = slot && slot.completedQty > 0;
                          const isLive = h === currentLiveHour;
                          const matchingLogForSlot = operatorLogs.find(r => r.hourSlot === h || Number(r.startTime?.split(":")[0]) === h);

                          const onCellClick = () => {
                            if (matchingLogForSlot) {
                              handleEditPieceLog(matchingLogForSlot);
                            } else if (hasSlotData && operatorLogs.length > 0) {
                              handleEditPieceLog(operatorLogs[0]);
                            } else {
                              handleQuickCellClick(row.operatorId, h);
                            }
                          };

                          renderedHourCells.push(
                            <td 
                              key={`slot-${row.operatorId}-${h}`} 
                              onClick={onCellClick}
                              className={`p-1.5 text-center border-l border-slate-100 transition-all cursor-pointer relative ${
                                isLive ? "bg-emerald-50/40" : ""
                              } ${hasSlotData ? "bg-slate-50/40 hover:bg-slate-100" : "hover:bg-slate-50"}`}
                            >
                              {hasSlotData ? (
                                <div className="inline-flex flex-col items-center justify-center p-1 bg-white border border-slate-200 rounded-lg shadow-2xs w-full min-h-[36px]">
                                  <div className="flex items-center gap-1">
                                    <span className="font-extrabold text-slate-900 font-mono text-xs">
                                      {slot.goodQty}
                                    </span>
                                    {slot.rejectQty > 0 && (
                                      <span className="px-1 py-0.2 bg-rose-100 text-rose-700 rounded text-[8.5px] font-bold">
                                        -{slot.rejectQty}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[8.5px] text-slate-500 font-medium truncate max-w-[55px]">
                                    {slot.workMinutes}m · {(() => {
                                      const sTot = slot.goodQty + (slot.rejectQty || 0);
                                      return sTot > 0 ? Number(((slot.goodQty / sTot) * 100).toFixed(1)) : 100;
                                    })()}%
                                  </span>
                                </div>
                              ) : (
                                <div className="h-8 flex items-center justify-center text-slate-300 group/cell hover:text-[#9C5B3C]">
                                  <span className="group-hover/cell:hidden">·</span>
                                  <Plus className="w-3.5 h-3.5 hidden group-hover/cell:inline-block text-[#9C5B3C]" />
                                </div>
                              )}
                            </td>
                          );
                        }
                      }

                      return (
                        <Fragment key={row.operatorId}>
                          <tr className={`group transition-colors ${hasProduction ? "bg-white hover:bg-slate-50/80" : "bg-slate-50/30 hover:bg-white"}`}>
                            {/* Sticky Operator Column */}
                            <td className="p-3 sticky left-0 z-10 bg-inherit shadow-[1px_0_0_#E6DDCE]">
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => toggleRowExpansion(row.operatorId)}
                                  className="text-slate-400 hover:text-slate-900 p-0.5 cursor-pointer"
                                  title="Toggle Run Details"
                                >
                                  {isExpanded ? <ChevronDown className="w-3.5 h-3.5 text-[#9C5B3C]" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                                </button>

                                <div className="truncate flex-1">
                                  <div className="font-bold text-slate-900 truncate text-xs group-hover:text-[#9C5B3C] transition-colors" title={row.operatorName}>
                                    {row.operatorName}
                                  </div>
                                  <div className="text-[10px] text-slate-500 font-mono flex items-center gap-1.5">
                                    <span>{row.employeeId}</span>
                                    <span>·</span>
                                    <span className="text-[9px] px-1 rounded bg-slate-100 text-slate-700 font-bold border border-slate-200">
                                      {opEntity?.role || "OPERATOR"}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* Rendered Hourly Columns */}
                            {renderedHourCells}

                            {/* Summary Columns */}
                            <td className="p-3 text-center border-l-2 border-slate-200 font-mono font-bold text-xs text-slate-900">
                              {row.totalCompleted > 0 ? (
                                <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                                  {row.totalCompleted}
                                </span>
                              ) : "—"}
                            </td>

                            <td className="p-3 text-center font-mono font-bold text-emerald-700 text-xs">
                              {row.totalGood > 0 ? row.totalGood : "—"}
                            </td>

                            <td className="p-3 text-center font-mono font-bold text-rose-600 text-xs">
                              {row.totalReject > 0 ? row.totalReject : "—"}
                            </td>

                            <td className="p-3 text-center font-mono text-slate-500 text-xs">
                              {row.totalWorkMinutes > 0 ? `${row.totalWorkMinutes}m` : "—"}
                            </td>

                            <td className="p-3 text-center">
                              {row.totalCompleted > 0 ? (
                                (() => {
                                  const passPct = Number(((row.totalGood / row.totalCompleted) * 100).toFixed(1));
                                  return (
                                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-bold font-mono shadow-2xs border ${
                                      passPct >= 95 
                                        ? "bg-emerald-50 text-emerald-800 border-emerald-300" 
                                        : passPct >= 90
                                          ? "bg-sky-50 text-sky-800 border-sky-300"
                                          : "bg-rose-50 text-rose-800 border-rose-300"
                                    }`}>
                                      <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />
                                      {passPct}%
                                    </span>
                                  );
                                })()
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>

                          {/* Expanded Drawer for Detailed Batch Runs */}
                          {isExpanded && (
                            <tr className="bg-slate-50/80 border-y border-slate-200">
                              <td colSpan={displayedHours.length + 6} className="p-4 pl-12">
                                <div className="space-y-3">
                                  <div className="flex items-center justify-between">
                                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                                      <Clock className="w-3.5 h-3.5 text-[#9C5B3C]" />
                                      Production Run Records for {row.operatorName} ({row.rawLogs?.length || 0} batches)
                                    </h4>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingLog(null);
                                        setPreselectedOperatorId(String(row.operatorId));
                                        setIsRecordModalOpen(true);
                                      }}
                                      className="text-xs font-bold text-[#9C5B3C] hover:underline flex items-center gap-1 cursor-pointer"
                                    >
                                      <Plus className="w-3 h-3" /> Log New Batch
                                    </button>
                                  </div>

                                  {row.rawLogs && row.rawLogs.length > 0 ? (
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                      {row.rawLogs.map(logItem => (
                                        <div key={logItem.id} className="p-3.5 bg-white border border-slate-200 rounded-xl shadow-2xs flex flex-col justify-between hover:border-[#9C5B3C]/40 transition-all">
                                          <div>
                                            <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                                              <span>{logItem.operationName || "Sewing Operation"}</span>
                                              <span className="font-mono text-emerald-700">{logItem.goodQty} ok / {logItem.rejectQty} rej</span>
                                            </div>
                                            <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between">
                                              <span>Time: {logItem.startTime?.slice(0, 5)}–{logItem.endTime?.slice(0, 5)}</span>
                                              <span>{logItem.actualTimeMinutes} mins</span>
                                            </div>
                                            <div className="text-[10.5px] text-slate-500 mt-1 flex items-center justify-between">
                                              <span>Machine: {logItem.machineCode || "—"}</span>
                                              {(() => {
                                                const tQty = (logItem.goodQty || 0) + (logItem.rejectQty || 0);
                                                const pPct = tQty > 0 ? Number(((logItem.goodQty / tQty) * 100).toFixed(1)) : 100;
                                                return <span className="font-bold text-emerald-700 font-mono">{pPct}% Pass</span>;
                                              })()}
                                            </div>
                                          </div>
                                          
                                          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px]">
                                            <span className="text-slate-500">Target: {logItem.targetQty} pcs</span>
                                            <div className="flex items-center gap-2">
                                              <button
                                                type="button"
                                                onClick={() => handleEditPieceLog(logItem)}
                                                className="text-[#9C5B3C] hover:text-[#B06C49] flex items-center gap-1 font-bold cursor-pointer"
                                                title="Edit Run"
                                              >
                                                <Edit2 className="w-3 h-3" /> Edit
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleDeletePieceLog(logItem.id)}
                                                className="text-rose-500 hover:text-rose-700 flex items-center gap-1 font-bold cursor-pointer"
                                                title="Delete Run"
                                              >
                                                <Trash2 className="w-3 h-3" /> Delete
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-xs text-slate-400 italic">No detailed piece logs recorded for today.</p>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>

                {/* Table Footer Summary Row */}
                {filteredTimesheet.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100/90 border-t-2 border-slate-200 font-bold text-xs text-slate-900">
                      <td className="p-3 sticky left-0 z-20 bg-slate-100 shadow-[1px_0_0_#E6DDCE]">
                        Factory Floor Hourly Totals
                      </td>

                      {displayedHours.map(h => {
                        const tot = hourlyTotals[h];
                        return (
                          <td key={`tot-${h}`} className="p-2 text-center border-l border-slate-200 font-mono text-[10px]">
                            {tot.completed > 0 ? (
                              <div>
                                <span className="font-extrabold text-emerald-700">{tot.good}</span>
                                {tot.reject > 0 && <span className="text-rose-600 ml-0.5">(-{tot.reject})</span>}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        );
                      })}

                      <td className="p-3 text-center border-l-2 border-slate-200 font-mono text-[#9C5B3C]">
                        {kpis24h.totalOperationCompleted}
                      </td>
                      <td className="p-3 text-center font-mono text-emerald-700">
                        {kpis24h.totalOperationGood}
                      </td>
                      <td className="p-3 text-center font-mono text-rose-600">
                        {kpis24h.totalReject}
                      </td>
                      <td className="p-3 text-center font-mono text-slate-500">
                        {kpis24h.totalWorkMins}m
                      </td>
                      <td className="p-3 text-center font-mono text-[#9C5B3C]">
                        {kpis24h.efficiency}%
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </DataCard>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════ */}
      {/* TAB 2: LIVE LINE BALANCING & EXECUTION MONITOR               */}
      {/* ══════════════════════════════════════════════════════════════ */}
      {activeTab === "line-monitoring" && (
        <div className="space-y-6">
          {/* Order & Line Balance Selection Header */}
          <div className="bg-white border border-[#E6DDCE] rounded-2xl p-6 shadow-[0_1px_3px_rgba(34,25,18,0.05)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-black text-[#221912]">Live Line Plan & Production Execution</h2>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full font-mono flex items-center gap-1 ${
                    linePlan ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-amber-50 text-amber-800 border border-amber-200"
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${linePlan ? "bg-emerald-500 animate-pulse" : "bg-amber-500"}`} />
                    {linePlan ? `Active Plan Linked (#${linePlan.id})` : "No Saved Plan Found"}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                <Link
                  to={`/line-balance?orderId=${selectedOrderId || ""}&lineId=${selectedLineId !== "ALL" ? selectedLineId : ""}&shiftId=${selectedShiftId !== "ALL" ? selectedShiftId : ""}`}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-[#E6DDCE] bg-[#F6F1E8] text-[#9C5B3C] text-xs font-bold hover:bg-[#EFE9DF] transition-colors cursor-pointer shadow-2xs"
                  title="Open Planned Lines & Balancing to modify station headcount and Takt Time"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>Configure in Line Balancing</span>
                </Link>
              </div>
            </div>

            {/* Context Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* 1. Order Selector */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#221912] block">Production Order (PO)</label>
                <CustomSelect
                  value={selectedOrderId}
                  onChange={newOrderId => {
                    setSelectedOrderId(newOrderId);
                    if (newOrderId) {
                      const matchingPlan = allLinePlans.find(p => String(p.orderId) === String(newOrderId));
                      if (matchingPlan && matchingPlan.lineId) {
                        setSelectedLineId(String(matchingPlan.lineId));
                      }
                    }
                  }}
                  options={[
                    { value: "", label: "— Select Production Order —" },
                    ...orders.map(o => ({
                      value: String(o.id),
                      label: o.orderNo,
                      sublabel: o.buyer || "General",
                      badge: `${(o.totalQuantity ?? 0).toLocaleString()} pcs`
                    }))
                  ]}
                  size="lg"
                />
                {selectedOrder && (
                  <span className="text-[11px] text-slate-500 block truncate font-medium">
                    Due: <strong>{deliveryCountdown.formatted}</strong> ({deliveryCountdown.days}d left)
                  </span>
                )}
              </div>

              {/* 2. Sewing Line */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#221912] block">Physical Sewing Line</label>
                <CustomSelect
                  value={selectedLineId}
                  onChange={newLineId => {
                    setSelectedLineId(newLineId);
                    if (newLineId !== "ALL") {
                      const matchingPlan = allLinePlans.find(p => String(p.lineId) === String(newLineId));
                      if (matchingPlan && String(matchingPlan.orderId) !== String(selectedOrderId)) {
                        setSelectedOrderId(String(matchingPlan.orderId));
                      }
                    }
                  }}
                  options={[
                    { value: "ALL", label: "All Lines" },
                    ...lines.map(l => ({
                      value: String(l.id),
                      label: `${l.lineCode} · ${l.lineName}`
                    }))
                  ]}
                  size="lg"
                />
                {selectedLine && (
                  <span className="text-[11px] text-slate-500 block truncate">
                    {selectedLine.floor || "Main Floor"} · {selectedLine.supervisorName || "Supervisor: Unassigned"}
                  </span>
                )}
              </div>

              {/* 3. Shift */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#221912] block">Active Shift</label>
                <CustomSelect
                  value={selectedShiftId}
                  onChange={val => setSelectedShiftId(val)}
                  options={[
                    { value: "ALL", label: "All Shifts" },
                    ...shifts.map(s => ({
                      value: String(s.id),
                      label: `${s.shiftName} (${s.startTime.slice(0, 5)}–${s.endTime.slice(0, 5)})`
                    }))
                  ]}
                  size="lg"
                />
              </div>

              {/* 4. Monitoring Date */}
              <div className="space-y-1.5">
                <ProductionDatePicker label="Execution Date" variant="field" value={selectedDate} onChange={setSelectedDate} productionDays={productionDays} />
              </div>
            </div>
          </div>

          {!linePlan ? (
            <DataCard>
              <EmptyState 
                title="No Line Plan Found for this Order" 
                description="To start live monitoring, open Planned Lines & Balancing to allocate workstations, operators, and save the line balance plan."
                action={
                  <Link
                    to={`/line-balance?orderId=${selectedOrderId || ""}&lineId=${selectedLineId !== "ALL" ? selectedLineId : ""}`}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#9C5B3C] text-white rounded-xl text-xs font-bold shadow-xs hover:bg-[#B06C49] transition-all cursor-pointer"
                  >
                    <Sliders className="w-4 h-4" />
                    <span>Create Line Plan Now</span>
                  </Link>
                }
              />
            </DataCard>
          ) : (
            <>
              {planTargetCheck && (
                <div role="status" className="mb-4 p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 leading-relaxed">
                  {planTargetCheck.kind === "stale" ? (
                    <>
                      This plan was saved with a target of <strong>{linePlan?.targetOutput} pcs/day</strong>, but {selectedOrder?.orderNo} now needs
                      about <strong>{planTargetCheck.perDay.toLocaleString()} pcs/day</strong> ({planTargetCheck.left.toLocaleString()} pcs left, due {planTargetCheck.due}).
                      The order changed after the plan was saved. <Link to={`/line-balance?orderId=${selectedOrderId}&lineId=${selectedLineId}`} className="font-bold underline">Open it in Planned Balancing</Link> and save the plan again.
                    </>
                  ) : (
                    <>
                      {selectedOrder?.orderNo} is due {planTargetCheck.due} with {planTargetCheck.left.toLocaleString()} pcs left and no working time remaining, so this
                      plan's target of {linePlan?.targetOutput} pcs/day can't meet it. Set a new completion date in Production Orders.
                    </>
                  )}
                </div>
              )}

              {/* ── 2. Live Calculation Summary Cards (Synced with Planned Lines & Balancing) ── */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* Card 1: TAKT & PITCH PACING */}
                <div className="bg-[#F6F1E8] border border-[#E6DDCE] rounded-2xl p-5 shadow-[0_1px_3px_rgba(34,25,18,0.05)] flex flex-col justify-between min-h-[135px]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#9C5B3C]">
                        LINE PACING & TAKT
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-[#9C5B3C] bg-white px-2.5 py-0.5 rounded-lg border border-[#E6DDCE] shrink-0 shadow-2xs">
                      Slowest station: {designedPitchTimeSecs.toFixed(1)}s
                    </span>
                  </div>

                  <div className="my-2 flex items-baseline gap-2 flex-wrap">
                    <span className="text-3xl font-black text-[#221912] font-mono tracking-tight">
                      {taktTimeSecs.toFixed(1)}
                    </span>
                    <span className="text-xs font-bold text-[#9C5B3C]">sec / pc</span>
                  </div>

                  <div className="text-[10.5px] text-[#8C7E6E] font-mono border-t border-[#E6DDCE]/60 pt-1.5 truncate flex items-center justify-between">
                    <span>
                      Slowest station: <strong className="text-[#221912] font-bold">{designedPitchTimeSecs.toFixed(1)}s</strong>
                    </span>
                    <span className="text-emerald-700 font-bold font-sans">
                      Target: {targetOutput} pcs
                    </span>
                  </div>
                </div>

                {/* Card 2: REQUIRED RUN RATE & ACTUAL OUTPUT */}
                <div className="bg-white border border-[#E6DDCE] rounded-2xl p-5 shadow-[0_1px_3px_rgba(34,25,18,0.05)] flex flex-col justify-between min-h-[135px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#8C7E6E]">
                      REMAINING SHIFT BALANCE
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-blue-700 bg-blue-50/90 px-2.5 py-1 rounded-lg border border-blue-200/80 shadow-2xs">
                      <TrendingUp className="w-3 h-3 text-blue-600" />
                      <span>{plannedHourlyTarget} pcs/hr</span>
                    </span>
                  </div>

                  <div className="my-2 flex items-baseline gap-1.5">
                    <span className="text-3xl font-black text-[#221912] font-mono">
                      {remainingShiftBalance.toLocaleString()}
                    </span>
                    <span className="text-xs font-semibold text-[#8C7E6E]">pcs balance ({targetOutput} quota)</span>
                  </div>

                  <div className="text-[10.5px] text-[#8C7E6E] flex items-center justify-between border-t border-slate-100 pt-1.5 font-mono">
                    <span>End-Line Output: <strong>{endLineOutput} pcs</strong></span>
                    <span className={remainingShiftBalance === 0 ? "text-emerald-700 font-bold" : "text-amber-700 font-bold"}>
                      {remainingShiftBalance === 0 ? "✓ Quota Achieved" : `${remainingShiftBalance} pcs remaining`}
                    </span>
                  </div>
                </div>

                {/* Card 3: WORK CONTENT SMV */}
                <div className="bg-white border border-[#E6DDCE] rounded-2xl p-5 shadow-[0_1px_3px_rgba(34,25,18,0.05)] flex flex-col justify-between min-h-[135px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#8C7E6E]">
                      WORK CONTENT (SMV)
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-slate-700 bg-slate-100/90 px-2.5 py-1 rounded-lg border border-slate-200/80 shadow-2xs">
                      <Layers className="w-3 h-3 text-slate-500" />
                      <span>{plannedStations.length} Operations ({totalAllocatedOps} Ops)</span>
                    </span>
                  </div>

                  <div className="my-2 flex items-baseline gap-1.5">
                    <span className="text-3xl font-black text-[#221912] font-mono">
                      {totalLineSMVSecs.toFixed(1)}
                    </span>
                    <span className="text-xs font-semibold text-[#8C7E6E] font-mono">sec</span>
                  </div>

                  <div className="text-[10.5px] text-[#8C7E6E] flex items-center justify-between border-t border-slate-100 pt-1.5">
                    <span>Slowest station: {designedPitchTimeSecs.toFixed(1)}s</span>
                    <span>Stations: {plannedStations.length}</span>
                  </div>
                </div>

                {/* Card 4: END-LINE THROUGHPUT & PROGRESS */}
                <div className="bg-white border border-[#E6DDCE] rounded-2xl p-5 shadow-[0_1px_3px_rgba(34,25,18,0.05)] flex flex-col justify-between min-h-[135px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#8C7E6E]">
                      END-LINE FLOW & PROGRESS
                    </span>
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-bold shadow-2xs border ${
                      plannedEfficiency >= 80
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200/90"
                        : "bg-sky-50 text-sky-800 border-sky-200/90"
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${
                        plannedEfficiency >= 80 ? "bg-emerald-500" : "bg-sky-500"
                      }`} />
                      <span>{plannedEfficiency}% Plan Eff · {lineBalanceEfficiency}% Bal</span>
                    </span>
                  </div>

                  <div className="my-2 flex items-baseline gap-1.5">
                    <span className="text-3xl font-black text-[#221912] font-mono">
                      {endLineOutput}
                    </span>
                    <span className="text-xs font-semibold text-[#8C7E6E]">/ {targetOutput} pcs ({((endLineOutput / Math.max(1, targetOutput)) * 100).toFixed(1)}%)</span>
                  </div>

                  <div className="text-[10.5px] text-[#8C7E6E] flex items-center justify-between border-t border-slate-100 pt-1.5">
                    <span className={remainingShiftBalance === 0 ? "text-emerald-700 font-bold" : "text-slate-600"}>
                      {remainingShiftBalance === 0 ? "✓ Shift Target Met" : `Bal: ${remainingShiftBalance} pcs remaining`}
                    </span>
                    <span>Order #{selectedOrder?.orderNo}</span>
                  </div>
                </div>
              </div>

              {/* ── 3. Station-by-Station Execution vs Balanced Capacity Table ── */}
              {orderlessOnDate.runs > 0 && (
                <div role="status" className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 leading-relaxed">
                  {orderlessOnDate.pieces.toLocaleString()} of the pieces shown for {selectedDate} ({orderlessOnDate.runs} runs) were recorded
                  <strong> without an order</strong>. They are shown here as this line's output, but they don't count toward {selectedOrder?.orderNo}'s
                  progress until they are recorded with its Order No.
                </div>
              )}
              <DataCard noPad>
                <DataCardHeader 
                  title="Station Workstation Allocations & Live Execution Tracking" 
                />
                <div className="overflow-x-auto custom-scrollbar">
                  <table className="w-full text-left border-collapse text-xs" style={{ minWidth: "1100px" }}>
                    <thead>
                      <tr className="bg-slate-50/90 border-b border-slate-200 text-[10.5px] uppercase font-bold tracking-wider text-slate-500 select-none">
                        <th className="py-3.5 px-4 w-16 text-center whitespace-nowrap">Seq</th>
                        <th className="py-3.5 px-4 w-60 whitespace-nowrap">Operation & Machine</th>
                        <th className="py-3.5 px-4 w-28 text-center whitespace-nowrap">Work Content (SMV)</th>
                        <th className="py-3.5 px-4 w-24 text-center bg-slate-100/60 whitespace-nowrap">Planned Ops</th>
                        <th className="py-3.5 px-4 w-64 bg-blue-50/30 whitespace-nowrap">Assigned Operator(s) & Skill</th>
                        <th className="py-3.5 px-4 w-36 text-center whitespace-nowrap">Planned Capacity</th>
                        <th className="py-3.5 px-4 w-32 text-center whitespace-nowrap">Actual Output Today</th>
                        <th className="py-3.5 px-4 w-36 text-center whitespace-nowrap">Measured Cycle Time</th>
                        <th className="py-3.5 px-4 w-32 text-center whitespace-nowrap">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {stationLiveExecution.map((st, idx) => {
                        return (
                          <tr
                            key={st.stationNum}
                            className={`group transition-colors duration-150 ${
                              st.isBottleneck ? "bg-rose-50/30 hover:bg-rose-50/50" : "bg-white hover:bg-slate-50/80"
                            }`}
                          >
                            {/* 1. Seq */}
                            <td className="py-3 px-4 text-center align-middle whitespace-nowrap">
                              <span
                                className={`w-8 h-8 rounded-xl inline-flex items-center justify-center font-mono font-bold text-xs border shadow-2xs ${
                                  st.isBottleneck
                                    ? "bg-rose-100 border-rose-300 text-rose-800 animate-pulse"
                                    : "bg-slate-100 border-slate-200 text-slate-700"
                                }`}
                              >
                                #{st.stationNum}
                              </span>
                            </td>

                            {/* 2. Operation & Machine */}
                            <td className="py-3 px-4 align-middle whitespace-nowrap">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-slate-900 text-sm">{st.operationName}</span>
                                  <span className="text-[10px] text-blue-700 bg-blue-50 px-1.5 py-0.2 rounded border border-blue-200 font-mono font-bold">
                                    {st.operationCode}
                                  </span>
                                  {st.isQcCheckpoint && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300 shadow-2xs">
                                      <ShieldCheck className="w-3 h-3 text-purple-600" />
                                      <span>QC Checkpoint</span>
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 font-medium">
                                  <Cpu className="w-3 h-3 text-slate-400" />
                                  <span>{st.machineType}</span>
                                </div>
                              </div>
                            </td>

                            {/* 3. Work Content (SMV) */}
                            <td className="py-3 px-4 text-center align-middle whitespace-nowrap">
                              <div className="flex flex-col items-center">
                                <span className="font-mono font-bold text-slate-900 text-sm">
                                  {(st.smvSeconds / 60).toFixed(2)} <span className="text-[10px] text-slate-400 font-normal">min</span>
                                </span>
                                <span className="text-[10px] text-blue-600 font-mono font-medium">
                                  ({st.smvSeconds.toFixed(1)} sec)
                                </span>
                              </div>
                            </td>

                            {/* 4. Planned Ops */}
                            <td className="py-3 px-4 text-center align-middle bg-slate-50/50 whitespace-nowrap">
                              <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-lg bg-slate-200/80 text-slate-800 font-mono font-bold text-xs border border-slate-300 shadow-2xs">
                                {st.allocatedOps} {st.allocatedOps > 1 ? "Ops Split" : "Op"}
                              </span>
                            </td>

                            {/* 5. Assigned Operator(s) & Certified Skill */}
                            <td className="py-3 px-4 align-middle bg-blue-50/20 whitespace-nowrap">
                              <div className="space-y-1">
                                {st.operatorDetails.length === 0 ? (
                                  <span className="text-slate-400 italic text-xs">Unassigned</span>
                                ) : (
                                  st.operatorDetails.map(opItem => (
                                    <div key={opItem.id} className="flex items-center gap-2">
                                      <span className="font-bold text-slate-800 text-xs">{opItem.name}</span>
                                      <span className="text-[10px] text-slate-500 font-mono">({opItem.empId})</span>
                                      {opItem.rating ? (
                                        <SkillLevelBadge rating={opItem.rating} size={11} />
                                      ) : (
                                        <span className="text-[9px] text-slate-400">Unrated</span>
                                      )}
                                    </div>
                                  ))
                                )}
                              </div>
                            </td>

                            {/* 6. Planned Capacity */}
                            <td className="py-3 px-4 text-center align-middle whitespace-nowrap">
                              <div className="flex flex-col items-center">
                                <span className="font-mono font-bold text-slate-900 text-xs">
                                  {st.plannedCapacityPerHour} pcs/hr
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  ({st.plannedCycleSecs.toFixed(1)}s planned)
                                </span>
                              </div>
                            </td>

                            {/* 7. Actual Output Today */}
                            <td className={`py-3 px-4 text-center align-middle whitespace-nowrap font-mono ${
                              plannedStations.length > 1 && idx === plannedStations.length - 1 ? "bg-amber-50/50" : ""
                            }`}>
                              {st.outputNotRecorded ? (
                                <span className="text-[11px] font-semibold text-amber-700 font-sans" title="No production is recorded for this station on this date; it takes the output of the next recorded station">
                                  Not recorded
                                </span>
                              ) : st.totalGood > 0 ? (
                                <div className="flex flex-col items-center">
                                  <div className="flex items-center gap-1 font-bold">
                                    <span className={plannedStations.length > 1 && idx === plannedStations.length - 1 ? "text-amber-900 font-extrabold text-sm" : "text-emerald-700 text-sm"}>
                                      {st.totalGood} ok
                                    </span>
                                    {st.totalReject > 0 && (
                                      <span className="text-rose-600 text-xs">(-{st.totalReject})</span>
                                    )}
                                  </div>
                                  {idx === 0 ? (
                                    <span className="text-[9px] text-emerald-700 font-mono font-bold mt-0.5">
                                      Line Inflow
                                    </span>
                                  ) : idx === plannedStations.length - 1 ? (
                                    <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300 shadow-2xs mt-0.5">
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-600 animate-pulse" />
                                      End-Line Completed: {st.totalGood} pcs
                                    </span>
                                  ) : (st.queueWip || 0) > 0 ? (
                                    st.isWipBottleneck ? (
                                      <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold text-rose-800 bg-rose-100 px-2 py-0.5 rounded-full border border-rose-300 shadow-2xs mt-0.5 animate-pulse" title={`Queue WIP (${st.queueWip} pcs) exceeds threshold limit (${st.wipThreshold} pcs)`}>
                                        ⚠️ +{st.queueWip} WIP (&gt; {st.wipThreshold} max)
                                      </span>
                                    ) : (
                                      <span className="text-[9.5px] text-amber-700 font-mono font-semibold mt-0.5" title={`Queue WIP: ${st.queueWip} pcs (Threshold: ${st.wipThreshold} pcs)`}>
                                        +{st.queueWip} WIP in queue (Max: {st.wipThreshold})
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-[9px] text-slate-400 font-mono mt-0.5">
                                      Synchronized flow
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>

                            {/* 8. Measured Cycle Time */}
                            <td className="py-3 px-4 text-center align-middle whitespace-nowrap font-mono">
                              {st.actualCycleSecs > 0 ? (
                                <div className="flex flex-col items-center">
                                  <span className={`font-bold text-xs ${st.actualCycleSecs > taktTimeSecs ? "text-rose-600" : "text-emerald-700"}`}>
                                    {st.actualCycleSecs.toFixed(1)}s / pc
                                  </span>
                                  <span className="text-[10px] text-slate-400">
                                    ({(3600 / st.actualCycleSecs).toFixed(0)} pcs/hr)
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 text-[11px]">—</span>
                              )}
                            </td>

                            {/* Action */}
                            <td className="py-3 px-4 text-center align-middle whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingLog(null);
                                  setPreselectedOperatorId(st.operatorIds.length > 0 ? String(st.operatorIds[0]) : "");
                                  setPreselectedOperationId(String(st.operationId));
                                  setPreselectedOrderIdForModal(selectedOrderId || "");
                                  setPreselectedMachineCode(st.machineType);
                                  setIsRecordModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F6F1E8] hover:bg-[#EFE9DF] text-[#9C5B3C] border border-[#E6DDCE] text-xs font-bold transition-colors cursor-pointer shadow-2xs"
                                title="Log piece run batch for this station"
                              >
                                <Plus className="w-3.5 h-3.5" /> Log Pieces
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </DataCard>

            </>
          )}
        </div>
      )}

      {/* ── Record Piece Modal Dialog (Create & Edit Mode) ─────────── */}
      {isRecordModalOpen && (
        <RecordPieceModal
          isOpen={isRecordModalOpen}
          onClose={() => {
            setIsRecordModalOpen(false);
            setEditingLog(null);
          }}
          onSuccess={() => loadData(false)}
          onDelete={handleDeletePieceLog}
          operators={operators}
          operations={operations}
          orders={orders}
          stationFlowList={stationLiveExecution.map(s => ({
            stationNum: s.stationNum,
            operationId: s.operationId,
            operationName: s.operationName,
            totalGood: s.totalGood,
            rawGood: s.rawGood || s.totalGood,
          }))}
          initialDate={selectedDate}
          initialOperatorId={preselectedOperatorId}
          initialOperationId={preselectedOperationId}
          initialOrderId={preselectedOrderIdForModal}
          initialMachineCode={preselectedMachineCode}
          initialStartTime={preselectedTime}
          editingLog={editingLog}
        />
      )}
    </div>
  );
}
