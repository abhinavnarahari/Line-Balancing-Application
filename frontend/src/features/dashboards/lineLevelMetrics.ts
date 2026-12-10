/**
 * Line-Level Operations & Efficiency Metrics Engine
 *
 * Implements rigorous garment manufacturing & industrial engineering calculations:
 * 1. Planned Daily Output (Target Pcs) vs Actual Good & Reject Pieces Produced
 * 2. Output Variance & Target Attainment Percentage
 * 3. Planned Line Design Efficiency (Engineered OB) vs Actual Floor Operating Efficiency (Earned vs Clock Minutes)
 * 4. Manning Headcount Fulfillment (Required vs Deployed Operators & Vacancies)
 * 5. Sequential Workstation Manning Map with Cycle Time, Pitch Time, and Bottlenecks
 */

import type { SewingLine } from "../lines/api";
import { clampRating, DEFAULT_REQUIRED_RATING } from "../skill-matrix/skillScale";
import type { Order } from "../orders/api";
import type { OperationBulletin } from "../bulletins/api";
import { bulletinForPlanOrStyle, pickBulletinForStyle } from "../bulletins/bulletinChoice";
import { lineStyleNo } from "../lines/lineStyle";
import type { LinePlan } from "../line-balance/api";
import type { Operator } from "../operators/api";
import type { Shift } from "../shifts/types";
import type { OperatorTimesheet24h, PieceProductionLog } from "../production-logs/api";
import type { AttendanceRecord } from "../attendance/api";
import { generateLineBalancingScenarios } from "../bulletins/lineBalancingScenarios";
import { needsManning } from "./lineManning";
import { finishedGarmentsForOrder } from "../line-balance/orderProgress";
import { toLocalDateString } from "../../utils/date";

export interface LineStationCoverage {
  sequence: number;
  operationId?: number | string;
  operationCode?: string;
  operationName: string;
  machineType: string;
  smv: number;
  effectiveCycleTime: number;
  requiredOperators: number;
  deployedOperators: number;
  assignedOperatorName: string | null;
  assignedEmployeeId: string | null;
  assignedOperatorRating: number;
  isBottleneck: boolean;
  actualPiecesLogged: number;
  status: "Manned" | "Vacant" | "Bottleneck" | "Multi-Manned";
}

export interface LineOperationsSummary {
  lineId: string | number;
  lineCode: string;
  lineName: string;
  lineType: string;
  floor: string;
  supervisorName: string;
  status: "Running" | "Ramping Up" | "Needs Attention" | "No Plan";
  activeShiftTiming: string;

  // Order & Style context
  activeOrderId: string | number | null;
  activeOrderNo: string;
  activeStyleName: string;
  buyer: string;
  orderQuantity: number;
  hasPlan: boolean;
  totalSmvSeconds: number;

  // 1. Planned vs Actual Output
  dailyPlannedOutput: number;
  dailyActualGoodOutput: number;
  dailyActualRejectOutput: number;
  dailyTotalOutput: number;
  outputVariance: number; // actual - planned (negative = deficit)
  targetAttainmentPercent: number; // (actual / planned) * 100
  defectRatePercent: number; // rejects ÷ (good + rejects) across all operations, %
  goodPasses: number;
  targetHourlyOutput: number;
  actualHourlyRunRate: number;

  // 2. Line Design Efficiency vs Actual Operating Efficiency
  lineDesignEfficiency: number; // Engineered balanced target efficiency (%)
  actualOperatingEfficiency: number; // Floor earned / work minutes operating efficiency (%)
  efficiencyVariance: number; // actual - design (%)
  balanceDelay: number; // 100% − line balance efficiency of the manned stations (0 when nothing is manned)
  /** True when today's logs give a real operating efficiency; otherwise show "—" */
  efficiencyMeasured: boolean;
  /** Finished garments of the line's order so far (cumulative, end-of-line) */
  orderCompletedTillNow: number;
  pitchTime: number; // minutes
  pitchTimeSec: number; // seconds
  taktTimeSec: string;

  // 3. Operators Required vs. Deployed
  operatorsRequired: number;
  operatorsDeployed: number;
  manpowerVariance: number; // deployed - required (negative = deficit)
  manningFulfillmentPercent: number; // (deployed / required) * 100
  vacantStationCount: number;

  // 4. Pacing Bottleneck
  bottleneckOpName: string;
  bottleneckMachineType: string;
  bottleneckCycleTime: number;

  // 5. Workstation Sequential Layout
  stations: LineStationCoverage[];
}

export interface LineLevelAggregates {
  totalPlannedOutput: number;
  totalActualGoodOutput: number;
  totalActualRejectOutput: number;
  overallAttainmentPercent: number;
  totalOrderQuantity: number;
  totalCompletedTillNow: number;
  overallOrderCompletionPercent: number;
  avgDesignEfficiency: number;
  avgActualEfficiency: number;
  /** False when no line has production logged today (show "—" instead of a gap) */
  actualEfficiencyMeasured: boolean;
  overallEfficiencyGap: number;
  totalOperatorsRequired: number;
  totalOperatorsDeployed: number;
  overallManningPercent: number;
  totalVacantStations: number;
  activeLinesCount: number;
  runningLinesCount: number;
  activeShiftTiming: string;
  overallDefectRate: number;
}

export function computeLineLevelOperationsData(
  lines: SewingLine[] = [],
  orders: Order[] = [],
  bulletins: OperationBulletin[] = [],
  linePlans: LinePlan[] = [],
  operators: Operator[] = [],
  shifts: Shift[] = [],
  timesheetData: OperatorTimesheet24h[] = [],
  pieceLogs: PieceProductionLog[] = [],
  _attendance: AttendanceRecord[] = [],
  /** All production logs of the released plans' orders (for cumulative finished garments) */
  orderLogs: PieceProductionLog[] = []
): { lines: LineOperationsSummary[]; aggregates: LineLevelAggregates } {
  const activeLines = lines.filter((l) => l.active !== false);
  const activeOperators = operators.filter((o) => o.active !== false);
  const activeShifts = shifts.filter((s) => s.active !== false);

  // Determine active shift schedule
  const now = new Date();
  const currentTotalMins = now.getHours() * 60 + now.getMinutes();

  let activeShift: Shift | null = null;
  for (const s of activeShifts) {
    const [sh = 8, sm = 0] = (s.startTime || "08:00").split(":").map(Number);
    const [eh = 17, em = 0] = (s.endTime || "17:00").split(":").map(Number);
    const startMins = sh * 60 + sm;
    let endMins = eh * 60 + em;
    if (endMins <= startMins) endMins += 24 * 60;

    const adjustedCurrent = currentTotalMins < startMins && endMins > 24 * 60
      ? currentTotalMins + 24 * 60
      : currentTotalMins;

    if (adjustedCurrent >= startMins && adjustedCurrent < endMins) {
      activeShift = s;
      break;
    }
  }
  if (!activeShift && activeShifts.length > 0) {
    activeShift = activeShifts[0];
  }

  let grossShiftMins = 480;
  let breakMins = 60;
  if (activeShift) {
    const [sh = 8, sm = 0] = (activeShift.startTime || "08:00").split(":").map(Number);
    const [eh = 17, em = 0] = (activeShift.endTime || "17:00").split(":").map(Number);
    let mins = (eh * 60 + em) - (sh * 60 + sm);
    if (mins <= 0) mins += 24 * 60;
    grossShiftMins = mins;
    breakMins = Number(activeShift.breakDurationMinutes ?? 60);
  }
  const netWorkingMinutes = Math.max(60, grossShiftMins - breakMins);
  const shiftHours = Math.round((netWorkingMinutes / 60) * 10) / 10;
  // Hours since the shift's real start (not a fixed 08:00), between 1 and the shift length
  const [shiftStartH = 8, shiftStartM = 0] = (activeShift?.startTime || "08:00").split(":").map(Number);
  let minsSinceStart = now.getHours() * 60 + now.getMinutes() - (shiftStartH * 60 + shiftStartM);
  if (minsSinceStart < 0) minsSinceStart += 24 * 60;
  const elapsedHours = Math.max(1, Math.min(shiftHours, minsSinceStart / 60));
  const todayStr = toLocalDateString();

  const activeShiftTimingStr = activeShift
    ? `${activeShift.shiftName} (${activeShift.startTime.slice(0, 5)}–${activeShift.endTime.slice(0, 5)})`
    : "Shift A (08:00–16:30)";

  // Pre-index helpers (prioritize active plans, then latest id)
  const planByLineId = new Map<string, LinePlan>();
  const setBetterPlan = (key: string, p: LinePlan) => {
    const existing = planByLineId.get(key);
    if (!existing) {
      planByLineId.set(key, p);
      return;
    }
    const isPActive = String(p.status).toLowerCase() === "active";
    const isExistingActive = String(existing.status).toLowerCase() === "active";
    if (isPActive && !isExistingActive) {
      planByLineId.set(key, p);
    } else if (isPActive === isExistingActive && Number(p.id) > Number(existing.id)) {
      planByLineId.set(key, p);
    }
  };

  linePlans.forEach((p) => {
    if (p.lineId != null) setBetterPlan(String(p.lineId), p);
    if (p.lineCode) setBetterPlan(p.lineCode, p);
  });

  const orderById = new Map<string, Order>();
  orders.forEach((o) => {
    if (o.id != null) orderById.set(String(o.id), o);
  });

  const opById = new Map<string, Operator>();
  activeOperators.forEach((o) => {
    opById.set(String(o.id), o);
    opById.set(o.employeeId, o);
  });

  const calculatedLines: LineOperationsSummary[] = activeLines.map((line) => {
    const plan = planByLineId.get(String(line.id)) || planByLineId.get(line.lineCode) || null;
    const order = plan?.orderId ? orderById.get(String(plan.orderId)) || null : null;

    // Bulletin: the one the line's plan was built on; a line without a plan uses its own style's published
    // bulletin (never another style's, never bulletins[0])
    const bulletin: OperationBulletin | null = plan
      ? bulletinForPlanOrStyle(bulletins, plan, { styleId: order?.styleId, styleNo: order?.styleNo })
      : pickBulletinForStyle(bulletins, { styleNo: lineStyleNo(line) });

    const hasPlan = plan !== null;

    // ── 1. Deployed & Required Manning ──
    let requiredOperators = Number(line.operatorCount) || 12;
    let deployedOperators = 0;
    const assignedOpIds = new Set<string>();

    if (plan && plan.assignments && plan.assignments.length > 0) {
      plan.assignments.forEach((asg) => {
        if (asg.operatorId != null) {
          deployedOperators++;
          assignedOpIds.add(String(asg.operatorId));
        }
      });
    }

    // ── 2. Design Efficiency & Target Output ──
    let designEff = Number(line.targetEfficiencyPercent) || (plan?.plannedEfficiency ? Number(plan.plannedEfficiency) : 80.0);
    let pitchTimeMin = 0.45;
    let bottleneckName = "—";
    let bottleneckMachine = "—";
    let bottleneckTime = 0;
    let totalSmvSec = 0;

    if (bulletin && bulletin.lines && bulletin.lines.length > 0) {
      totalSmvSec = bulletin.lines.reduce((sum, l) => sum + (Number(l.smv) || 0), 0);
      const opsInput = bulletin.lines.map((l) => ({
        id: l.id || l.sequence,
        sequence: l.sequence,
        name: l.operationName || l.operationCode || `Step ${l.sequence}`,
        code: l.operationCode,
        smv: Number(l.smv) || 0.45,
        machineType: l.machineType,
      }));

      const scenarios = generateLineBalancingScenarios(opsInput, requiredOperators, shiftHours);
      const recScenario = scenarios.find((s) => s.id === "recommended") || scenarios[0];

      if (recScenario) {
        designEff = plan?.plannedEfficiency ? Number(plan.plannedEfficiency) : recScenario.lineBalanceEfficiency;
        pitchTimeMin = recScenario.pitchTime;
        bottleneckName = recScenario.bottleneckOpName;
        bottleneckMachine = recScenario.bottleneckMachineType;
        bottleneckTime = recScenario.bottleneckCycleTime;
        requiredOperators = recScenario.totalMachines || requiredOperators;
      }
    }

    // ── 3. Output Targets: Planned vs Actual from Live Logs ──
    let dailyPlannedOutput = 0;
    if (plan?.targetOutput && Number(plan.targetOutput) > 0) {
      dailyPlannedOutput = Number(plan.targetOutput);
    } else if (line.capacityPerDay && Number(line.capacityPerDay) > 0) {
      dailyPlannedOutput = Number(line.capacityPerDay);
    } else {
      dailyPlannedOutput = Math.round(75 * shiftHours);
    }

    const targetHourlyOutput = Math.max(1, Math.round(dailyPlannedOutput / (shiftHours || 8)));

    // ── 6. Sequential Station Mapping ──
    const stations: LineStationCoverage[] = [];
    const sourceOps = bulletin && bulletin.lines && bulletin.lines.length > 0 ? bulletin.lines : [];

    let vacantCount = 0;
    // Operators per station, keyed by the station's bulletin line only (station ids, operation ids and list positions
    // used to share one map and collide). Plans built from master operations (no bulletin line) match by operation.
    const operatorsByBulletinLine = new Map<string, string[]>();
    const operatorsByOperation = new Map<string, string[]>();
    const addTo = (m: Map<string, string[]>, key: string, id: string) => m.set(key, [...(m.get(key) || []), id]);
    if (plan && plan.assignments) {
      plan.assignments.forEach((asg) => {
        if (asg.operatorId == null) return;
        const opIdStr = String(asg.operatorId);
        if (asg.bulletinLineId != null) addTo(operatorsByBulletinLine, String(asg.bulletinLineId), opIdStr);
        else if (asg.operationId != null) addTo(operatorsByOperation, String(asg.operationId), opIdStr);
      });
    }

    const stationGoodOutputs: number[] = [];
    let totalLineWorkMinutes = 0;
    let totalLineEarnedMinutes = 0;
    let actualReject = 0;
    let goodPasses = 0; // good pieces of every operation (pieces checked = good passes + rejects)

    sourceOps.forEach((op, opIdx) => {
      const smvVal = Number(op.smv) || 0.45;
      const isBottleneckStation = bottleneckTime > 0 && smvVal >= bottleneckTime - 0.02;
      const isMultiManned = isBottleneckStation && requiredOperators > sourceOps.length;
      const reqCount = isMultiManned ? 2 : 1;

      const assignedIds =
        (op.id != null ? operatorsByBulletinLine.get(String(op.id)) : undefined) ??
        (op.operationId != null ? operatorsByOperation.get(String(op.operationId)) : undefined) ??
        [];
      const assignedOps = assignedIds.map((id) => opById.get(id)).filter((o): o is Operator => !!o);
      const assignedOp = assignedOps[0] || null;
      const isVacant = !assignedOp;
      if (isVacant) vacantCount++;

      const depCount = assignedOps.length;

      let stStatus: LineStationCoverage["status"] = "Manned";
      if (isVacant) stStatus = "Vacant";
      else if (isBottleneckStation) stStatus = "Bottleneck";
      else if (isMultiManned) stStatus = "Multi-Manned";

      // Look up pieces logged by this operator today
      let piecesLogged = 0;
      assignedOps.forEach((ao) => {
        const opTimesheet = timesheetData.find((t) => String(t.operatorId) === String(ao.id) || t.employeeId === ao.employeeId);
        piecesLogged += opTimesheet?.totalGood || 0;
      });
      if (piecesLogged > 0) {
        stationGoodOutputs.push(piecesLogged);
      }

      stations.push({
        sequence: op.sequence || opIdx + 1,
        operationId: op.operationId,
        operationCode: op.operationCode,
        operationName: op.operationName || `Operation Step ${opIdx + 1}`,
        machineType: op.machineType || "Single Needle Lockstitch (SNLS)",
        smv: smvVal,
        effectiveCycleTime: smvVal / Math.max(1, depCount || 1),
        requiredOperators: reqCount,
        deployedOperators: depCount,
        assignedOperatorName: assignedOp ? assignedOp.name : null,
        assignedEmployeeId: assignedOp ? assignedOp.employeeId : null,
        assignedOperatorRating: op.skillRatingRequired ? clampRating(op.skillRatingRequired) : DEFAULT_REQUIRED_RATING,
        isBottleneck: isBottleneckStation,
        actualPiecesLogged: piecesLogged,
        status: stStatus,
      });
    });

    // ── 3. Output Targets: Planned vs Actual Finished Garments from Flow Logs ──
    timesheetData.forEach((row) => {
      const isForThisLine =
        assignedOpIds.has(String(row.operatorId)) ||
        (row.department && row.department.toLowerCase().includes(line.lineName.toLowerCase())) ||
        (row.department && row.department.toLowerCase().includes(line.lineCode.toLowerCase()));

      if (isForThisLine) {
        goodPasses += row.totalGood || 0;
        actualReject += row.totalReject || 0;
        totalLineWorkMinutes += row.totalWorkMinutes || 0;
        totalLineEarnedMinutes += row.totalEarnedMinutes || 0;
      }
    });

    pieceLogs.forEach((pl) => {
      const isForThisLine =
        assignedOpIds.has(String(pl.operatorId)) ||
        (pl.department && pl.department.toLowerCase().includes(line.lineName.toLowerCase())) ||
        (pl.department && pl.department.toLowerCase().includes(line.lineCode.toLowerCase()));

      if (isForThisLine && !timesheetData.some((t) => (t.rawLogs || []).some((rl) => rl.id === pl.id))) {
        actualReject += pl.rejectQty || 0;
      }
    });

    // Progressive Sewing Line Finished Garments: bounded by end-of-line station throughput
    const activeLineOpGoods = timesheetData
      .filter((t) => assignedOpIds.has(String(t.operatorId)))
      .map((t) => t.totalGood || 0)
      .filter((g) => g > 0);

    const actualGood = stationGoodOutputs.length > 0
      ? Math.min(...stationGoodOutputs)
      : (activeLineOpGoods.length > 0 ? Math.min(...activeLineOpGoods) : 0);

    const dailyTotalOutput = actualGood + actualReject;
    const outputVariance = actualGood - dailyPlannedOutput;
    const targetAttainmentPercent = dailyPlannedOutput > 0 ? Math.min(100, Math.round((actualGood / dailyPlannedOutput) * 100)) : 0;
    const actualHourlyRunRate = Math.round(actualGood / elapsedHours);
    // Reject rate = rejects ÷ pieces checked (good + rejects) across all operations — same as Monitoring's DHU
    const defectRatePercent = goodPasses + actualReject > 0 ? Math.round((actualReject / (goodPasses + actualReject)) * 10000) / 100 : 0;

    // ── 4. Operating Efficiency: Real Earned / Clock Time Calculation ──
    let actualOperatingEff = 0;
    if (totalLineWorkMinutes > 0 && totalLineEarnedMinutes > 0) {
      actualOperatingEff = Math.round((totalLineEarnedMinutes / totalLineWorkMinutes) * 1000) / 10;
    } else if (actualGood > 0 && totalSmvSec > 0 && deployedOperators > 0) {
      const totalEarnedSecs = actualGood * totalSmvSec;
      const totalAvailableSecs = deployedOperators * elapsedHours * 3600;
      actualOperatingEff = Math.min(100, Math.round((totalEarnedSecs / totalAvailableSecs) * 1000) / 10);
    }
    // No production logged → no efficiency (it used to show the design efficiency minus a "manning penalty")
    const efficiencyMeasured = actualOperatingEff > 0;

    const efficiencyVariance = efficiencyMeasured ? Math.round((actualOperatingEff - designEff) * 10) / 10 : 0;

    // Balance delay from the real stations (same idea as Planned Lines): 100% − Σ work ÷ (operators × slowest cycle)
    const mannedStations = stations.filter((st) => st.deployedOperators > 0);
    const slowestCycle = mannedStations.reduce((m, st) => Math.max(m, st.effectiveCycleTime), 0);
    const workContent = mannedStations.reduce((sum, st) => sum + st.smv, 0);
    const manned = mannedStations.reduce((sum, st) => sum + st.deployedOperators, 0);
    const balanceEfficiency = slowestCycle > 0 && manned > 0 ? (workContent / (manned * slowestCycle)) * 100 : 0;
    const balanceDelay = balanceEfficiency > 0 ? Math.max(0, Math.round((100 - Math.min(100, balanceEfficiency)) * 10) / 10) : 0;

    // Finished garments of this line's order so far (end-of-line output, same figure as Planned Lines)
    const stationOps = [...sourceOps].sort((a, b) => (a.sequence || 0) - (b.sequence || 0)).map((op) => op.operationId);
    const orderCompletedTillNow = hasPlan && order?.id != null
      ? finishedGarmentsForOrder(orderLogs, stationOps, order.id, todayStr)
      : 0;

    // ── 5. Manning & Vacancies ──
    const manpowerVariance = deployedOperators - requiredOperators;
    const manningFulfillmentPercent = requiredOperators > 0 ? Math.min(100, Math.round((deployedOperators / requiredOperators) * 100)) : 0;

    // ── 7. Line Overall Status ──
    // Shared definition (lineManning.ts): needs manning = released plan with stations that have no operator.
    // "Ramping up" = fully manned but measured efficiency more than 8 points below design.
    let lineStatus: LineOperationsSummary["status"] = "Running";
    if (!hasPlan) {
      lineStatus = "No Plan";
    } else if (needsManning({ hasPlan, vacantStations: vacantCount })) {
      lineStatus = "Needs Attention";
    } else if (efficiencyMeasured && efficiencyVariance < -8) {
      lineStatus = "Ramping Up";
    }

    return {
      lineId: line.id,
      lineCode: line.lineCode,
      lineName: line.lineName,
      lineType: String(line.lineType || "Standard"),
      floor: line.floor || "Main Sewing Floor",
      supervisorName: line.supervisorName || "Line Supervisor",
      status: lineStatus,
      activeShiftTiming: activeShiftTimingStr,

      activeOrderId: order?.id || null,
      activeOrderNo: order?.orderNo || (hasPlan ? (plan?.orderId ? `PO-${plan.orderId}` : "Assigned Plan") : "No Order Active"),
      activeStyleName: order?.styleNo || (hasPlan ? "Style Linked" : "No Order Assigned"),
      buyer: order?.buyer || "—",
      orderQuantity: order?.totalQuantity || 0,
      hasPlan,
      totalSmvSeconds: totalSmvSec,

      dailyPlannedOutput,
      dailyActualGoodOutput: actualGood,
      dailyActualRejectOutput: actualReject,
      dailyTotalOutput,
      outputVariance,
      targetAttainmentPercent,
      defectRatePercent,
      goodPasses,
      targetHourlyOutput,
      actualHourlyRunRate,

      lineDesignEfficiency: designEff,
      actualOperatingEfficiency: actualOperatingEff,
      efficiencyVariance,
      balanceDelay,
      pitchTime: pitchTimeMin,
      pitchTimeSec: Math.round(pitchTimeMin * 60),
      // Takt = available time ÷ daily target (it used to show the pitch time)
      taktTimeSec: dailyPlannedOutput > 0 ? ((netWorkingMinutes * 60) / dailyPlannedOutput).toFixed(1) : "—",
      efficiencyMeasured,
      orderCompletedTillNow,

      operatorsRequired: requiredOperators,
      operatorsDeployed: deployedOperators,
      manpowerVariance,
      manningFulfillmentPercent,
      vacantStationCount: vacantCount,

      bottleneckOpName: bottleneckName,
      bottleneckMachineType: bottleneckMachine,
      bottleneckCycleTime: bottleneckTime,

      stations,
    };
  });

  // Compute Plant Aggregates
  const totalPlannedOutput = calculatedLines.reduce((s, l) => s + l.dailyPlannedOutput, 0);
  const totalActualGoodOutput = calculatedLines.reduce((s, l) => s + l.dailyActualGoodOutput, 0);
  const totalActualRejectOutput = calculatedLines.reduce((s, l) => s + l.dailyActualRejectOutput, 0);

  const overallAttainmentPercent = totalPlannedOutput > 0 ? Math.min(100, Math.round((totalActualGoodOutput / totalPlannedOutput) * 100)) : 0;
  const totalGoodPasses = calculatedLines.reduce((s, l) => s + (l.goodPasses || 0), 0);
  const overallDefectRate = totalGoodPasses + totalActualRejectOutput > 0
    ? Math.round((totalActualRejectOutput / (totalGoodPasses + totalActualRejectOutput)) * 10000) / 100 : 0;

  const avgDesignEfficiency =
    calculatedLines.length > 0
      ? Math.round((calculatedLines.reduce((s, l) => s + l.lineDesignEfficiency, 0) / calculatedLines.length) * 10) / 10
      : 82.5;

  // Plant operating efficiency: only lines with production logged today (no invented values)
  const measuredLines = calculatedLines.filter((l) => l.efficiencyMeasured);
  const avgActualEfficiency =
    measuredLines.length > 0
      ? Math.round((measuredLines.reduce((s, l) => s + l.actualOperatingEfficiency, 0) / measuredLines.length) * 10) / 10
      : 0;

  const actualEfficiencyMeasured = measuredLines.length > 0;
  const overallEfficiencyGap = actualEfficiencyMeasured ? Math.round((avgActualEfficiency - avgDesignEfficiency) * 10) / 10 : 0;

  const totalOperatorsRequired = calculatedLines.reduce((s, l) => s + l.operatorsRequired, 0);
  const totalOperatorsDeployed = calculatedLines.reduce((s, l) => s + l.operatorsDeployed, 0);
  const overallManningPercent = totalOperatorsRequired > 0 ? Math.min(100, Math.round((totalOperatorsDeployed / totalOperatorsRequired) * 100)) : 0;
  // Unmanned stations of released plans only (an unplanned line is "No plan", not "unmanned")
  const totalVacantStations = calculatedLines.filter((l) => l.status !== "No Plan").reduce((s, l) => s + l.vacantStationCount, 0);

  const runningLinesCount = calculatedLines.filter((l) => l.status === "Running").length;

  // Total Active Orders Quantity vs. Completed Till Now
  const totalOrderQuantity =
    calculatedLines.reduce((s, l) => s + (l.orderQuantity || 0), 0) ||
    orders.filter((o) => o.status !== "COMPLETED").reduce((s, o) => s + (Number(o.totalQuantity) || 0), 0) ||
    orders.reduce((s, o) => s + (Number(o.totalQuantity) || 0), 0);

  // Cumulative finished garments of the released plans' orders (it used to be today's output only)
  const totalCompletedTillNow = calculatedLines.reduce((s, l) => s + (l.orderCompletedTillNow || 0), 0);
  const overallOrderCompletionPercent =
    totalOrderQuantity > 0
      ? Math.round((totalCompletedTillNow / totalOrderQuantity) * 1000) / 10
      : 0;

  return {
    lines: calculatedLines,
    aggregates: {
      totalPlannedOutput,
      totalActualGoodOutput,
      totalActualRejectOutput,
      overallAttainmentPercent,
      totalOrderQuantity,
      totalCompletedTillNow,
      overallOrderCompletionPercent,
      avgDesignEfficiency,
      avgActualEfficiency,
      actualEfficiencyMeasured,
      overallEfficiencyGap,
      totalOperatorsRequired,
      totalOperatorsDeployed,
      overallManningPercent,
      totalVacantStations,
      activeLinesCount: calculatedLines.length,
      runningLinesCount,
      activeShiftTiming: activeShiftTimingStr,
      overallDefectRate,
    },
  };
}
