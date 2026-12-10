package com.qtech.linebalancing.allocation.service;

import com.qtech.linebalancing.allocation.dto.LineRequirementDTO;
import com.qtech.linebalancing.allocation.dto.PlanningContextDTO;
import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.line.repository.SewingLineRepository;
import com.qtech.linebalancing.linebalance.entity.BalanceWorkstation;
import com.qtech.linebalancing.linebalance.repository.BalanceWorkstationRepository;
import com.qtech.linebalancing.linedesign.entity.LineDesign;
import com.qtech.linebalancing.linedesign.entity.LineDesignMachine;
import com.qtech.linebalancing.linedesign.repository.LineDesignRepository;
import com.qtech.linebalancing.machine.entity.Machine;
import com.qtech.linebalancing.machine.repository.MachineRepository;
import com.qtech.linebalancing.operationbulletin.entity.BulletinLine;
import com.qtech.linebalancing.operationbulletin.entity.OperationBulletin;
import com.qtech.linebalancing.operationbulletin.repository.OperationBulletinRepository;
import com.qtech.linebalancing.order.entity.Order;
import com.qtech.linebalancing.order.repository.OrderRepository;
import com.qtech.linebalancing.shift.entity.Shift;
import com.qtech.linebalancing.shift.repository.ShiftRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
@Transactional(readOnly = true)
public class LineRequirementService {

    private final SewingLineRepository sewingLineRepository;
    private final OrderRepository orderRepository;
    private final OperationBulletinRepository bulletinRepository;
    private final LineDesignRepository lineDesignRepository;
    private final BalanceWorkstationRepository balanceWorkstationRepository;
    private final ShiftRepository shiftRepository;
    private final MachineRepository machineRepository;
    private final com.qtech.linebalancing.lineplan.repository.LinePlanRepository linePlanRepository;
    private final OperatorPoolService operatorPoolService;

    /** The order a line is really running: its released (active) line plan's order, if any. */
    private Order releasedOrderFor(SewingLine line) {
        return linePlanRepository.findByLine_IdAndStatusOrderByIdDesc(line.getId(), "active").stream()
                .map(com.qtech.linebalancing.lineplan.entity.LinePlan::getOrder)
                .filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    /**
     * The style's bulletin by the same rule as the frontend (bulletinChoice.ts): PUBLISHED/RELEASED, then APPROVED,
     * then DRAFT/UNDER_REVIEW; never ARCHIVED/OBSOLETE; highest revision wins. Null when the style has none.
     */
    private static OperationBulletin bestBulletinForStyle(List<OperationBulletin> all, Long styleId) {
        return all.stream()
                .filter(b -> b.getStyles() != null && b.getStyles().stream().anyMatch(st -> st.getId().equals(styleId)))
                .filter(b -> b.getStatus() != OperationBulletin.Status.ARCHIVED && b.getStatus() != OperationBulletin.Status.OBSOLETE)
                .min(Comparator.comparingInt((OperationBulletin b) -> switch (b.getStatus()) {
                            case PUBLISHED, RELEASED -> 0;
                            case APPROVED -> 1;
                            default -> 2;
                        })
                        .thenComparing(b -> b.getRevisionNumber() == null ? 0 : b.getRevisionNumber(), Comparator.reverseOrder())
                        .thenComparing(OperationBulletin::getId, Comparator.reverseOrder()))
                .orElse(null);
    }

    /** Paid working minutes of a shift: end − start (overnight aware) minus the break. Defaults to 7.5 h. */
    private static double netShiftMinutes(Shift shift) {
        if (shift == null || shift.getStartTime() == null || shift.getEndTime() == null) return 450.0;
        long mins = java.time.Duration.between(shift.getStartTime(), shift.getEndTime()).toMinutes();
        if (mins <= 0) mins += 24 * 60;
        int brk = shift.getBreakDurationMinutes() != null ? shift.getBreakDurationMinutes() : 0;
        return Math.max(60.0, mins - brk);
    }

    /** Hourly target from the line's daily capacity over the net shift time (same basis as Planned Lines: 1000 / 7.5 h = 133). */
    private static int capacityHourlyTarget(SewingLine line, double netMinutes) {
        int perDay = line.getCapacityPerDay() != null && line.getCapacityPerDay() > 0 ? line.getCapacityPerDay() : 1000;
        return (int) Math.round(perDay * 60.0 / netMinutes);
    }

    public PlanningContextDTO.Response getPlanningContext(LocalDate date, Long shiftId, List<Long> lineIds) {
        LocalDate planningDate = date != null ? date : LocalDate.now();
        List<Shift> shifts = shiftRepository.findByActiveOrderByShiftCodeAsc(true);
        Shift selectedShift = null;
        if (shiftId != null) {
            selectedShift = shiftRepository.findById(shiftId).orElse(null);
        }
        if (selectedShift == null && !shifts.isEmpty()) {
            selectedShift = shifts.get(0);
        }
        final double netMinutes = netShiftMinutes(selectedShift);

        List<SewingLine> allLines = new ArrayList<>(sewingLineRepository.findByActive(true));
        allLines.sort(Comparator.comparing(SewingLine::getLineCode, Comparator.nullsLast(String.CASE_INSENSITIVE_ORDER)));

        List<Order> activeOrders = orderRepository.findAllByOrderByCreatedAtDesc();
        List<Machine> machines = machineRepository.findByActive(true);
        List<OperationBulletin> allBulletins = bulletinRepository.findAllByOrderByCreatedAtDesc();

        int totalTargetHourly = 0;
        int totalDesignedManpower = 0;
        List<PlanningContextDTO.LineSummaryItem> lineSummaries = new ArrayList<>();

        for (SewingLine line : allLines) {
            // Find latest line design or active order for this line
            List<LineDesign> designs = lineDesignRepository.findByLineId(line.getId());
            LineDesign design = designs.stream().findFirst().orElse(null);

            // The line's real order: its released plan, else its line design. No guessing from other orders.
            Order lineOrder = releasedOrderFor(line);
            if (lineOrder == null && design != null) lineOrder = design.getOrder();

            OperationBulletin bulletin = null;
            if (line.getCurrentBulletin() != null) {
                bulletin = allBulletins.stream().filter(b -> b.getBulletinCode().equalsIgnoreCase(line.getCurrentBulletin())).findFirst().orElse(null);
            }
            if (bulletin == null && design != null) {
                bulletin = design.getBulletin();
            }
            if (bulletin == null && lineOrder != null && lineOrder.getStyle() != null) {
                final Long sId = lineOrder.getStyle().getId();
                bulletin = bestBulletinForStyle(allBulletins, sId);
            }

            int targetHourly = design != null ? design.getTargetHourlyOutput() : capacityHourlyTarget(line, netMinutes);
            double eff = design != null ? design.getPlannedEfficiency() : (line.getTargetEfficiencyPercent() != null ? line.getTargetEfficiencyPercent().doubleValue() : 80.0);
            int manpower = design != null ? design.getTotalOperators() : (line.getOperatorCount() > 0 ? line.getOperatorCount() : 10);

            boolean isIncludedInTotals = (lineIds == null || lineIds.isEmpty() || lineIds.contains(line.getId()));
            if (isIncludedInTotals) {
                totalTargetHourly += targetHourly;
                totalDesignedManpower += manpower;
            }

            lineSummaries.add(PlanningContextDTO.LineSummaryItem.builder()
                    .lineId(line.getId())
                    .lineCode(line.getLineCode())
                    .lineName(line.getLineName())
                    .lineType(line.getLineType())
                    .currentStyle(line.getCurrentStyle())
                    .currentBulletin(bulletin != null ? bulletin.getBulletinCode() : line.getCurrentBulletin())
                    .orderId(lineOrder != null ? lineOrder.getId() : null)
                    .orderNo(lineOrder != null ? lineOrder.getOrderNo() : "N/A")
                    .bulletinId(bulletin != null ? bulletin.getId() : null)
                    .bulletinCode(bulletin != null ? bulletin.getBulletinCode() : "N/A")
                    .revisionNumber(bulletin != null ? bulletin.getRevisionNumber() : 1)
                    .targetHourlyOutput(targetHourly)
                    .plannedEfficiency(eff)
                    .designedManpower(manpower)
                    .machineCount(line.getMachineCount())
                    .lineDesignId(design != null ? design.getId() : null)
                    .designCode(design != null ? design.getDesignCode() : null)
                    .build());
        }

        List<PlanningContextDTO.OrderSummaryItem> orderSummaries = activeOrders.stream().map(o -> {
            OperationBulletin b = null;
            if (o.getStyle() != null) {
                final Long sId = o.getStyle().getId();
                b = bestBulletinForStyle(allBulletins, sId);
            }
            return PlanningContextDTO.OrderSummaryItem.builder()
                    .orderId(o.getId())
                    .orderNo(o.getOrderNo())
                    .styleNo(o.getStyle() != null ? o.getStyle().getStyleNo() : "N/A")
                    .customerName(o.getBuyer() != null ? o.getBuyer() : "—")
                    .orderQuantity(o.getTotalQuantity())
                    .bulletinId(b != null ? b.getId() : null)
                    .bulletinCode(b != null ? b.getBulletinCode() : "N/A")
                    .bulletinRevision(b != null ? b.getRevisionNumber() : 1)
                    .build();
        }).toList();

        int availMachines = machines.stream().mapToInt(Machine::getQuantity).sum();

        double shiftHours = Math.round(netShiftMinutes(selectedShift) / 60.0 * 100.0) / 100.0;

        // Workforce from the same calculation as the operator pool (step 2), so both steps always agree
        var pool = operatorPoolService.getOperatorPool(planningDate, selectedShift != null ? selectedShift.getId() : null);
        int presentOps = (int) pool.stream().filter(o -> "PRESENT".equalsIgnoreCase(o.getAttendanceStatus())
                || "LATE".equalsIgnoreCase(o.getAttendanceStatus())).count();

        return PlanningContextDTO.Response.builder()
                .plantLocation("Unit 1 - Main Apparel Complex")
                .planningDate(planningDate)
                .shiftId(selectedShift != null ? selectedShift.getId() : null)
                .shiftName(selectedShift != null ? selectedShift.getShiftName() : "Shift 1 (General Morning)")
                .shiftWorkingHours(shiftHours)
                .selectedLines(lineSummaries)
                .activeOrders(orderSummaries)
                .totalTargetHourlyOutput(totalTargetHourly)
                .totalDesignedManpower(totalDesignedManpower)
                .totalAvailableOperators(pool.size())
                .totalPresentOperators(presentOps)
                .totalAbsentOperators(pool.size() - presentOps)
                .totalAvailableMachines(availMachines)
                .totalRequiredMachines(lineSummaries.stream().mapToInt(PlanningContextDTO.LineSummaryItem::getMachineCount).sum())
                .build();
    }

    public List<LineRequirementDTO> getLineRequirements(List<Long> lineIds) {
        // Same shift basis as the planning context: the first active shift
        final double netMinutes = netShiftMinutes(shiftRepository.findByActiveOrderByShiftCodeAsc(true).stream().findFirst().orElse(null));
        List<SewingLine> lines;
        if (lineIds != null && !lineIds.isEmpty()) {
            lines = new ArrayList<>(sewingLineRepository.findAllById(lineIds));
        } else {
            lines = new ArrayList<>(sewingLineRepository.findByActive(true));
        }
        lines.sort(Comparator.comparing(SewingLine::getLineCode, Comparator.nullsLast(String.CASE_INSENSITIVE_ORDER)));

        List<LineRequirementDTO> results = new ArrayList<>();
        List<OperationBulletin> allBulletins = bulletinRepository.findAllByOrderByCreatedAtDesc();

        for (SewingLine line : lines) {
            List<LineDesign> designs = lineDesignRepository.findByLineId(line.getId());
            LineDesign design = designs.stream().findFirst().orElse(null);

            // The line's real order: its released plan, else its line design. No guessing from other orders.
            Order order = releasedOrderFor(line);
            if (order == null && design != null) order = design.getOrder();

            OperationBulletin bulletin = null;
            if (line.getCurrentBulletin() != null) {
                bulletin = allBulletins.stream().filter(b -> b.getBulletinCode().equalsIgnoreCase(line.getCurrentBulletin())).findFirst().orElse(null);
            }
            if (bulletin == null && design != null) {
                bulletin = design.getBulletin();
            }
            if (bulletin == null && order != null && order.getStyle() != null) {
                final Long sId = order.getStyle().getId();
                bulletin = bestBulletinForStyle(allBulletins, sId);
            }

            int targetHourly = design != null ? design.getTargetHourlyOutput() : capacityHourlyTarget(line, netMinutes);
            double eff = design != null ? design.getPlannedEfficiency() : (line.getTargetEfficiencyPercent() != null ? line.getTargetEfficiencyPercent().doubleValue() : 80.0);
            double takt = targetHourly > 0 ? (3600.0 / targetHourly) : 51.4;
            double reqCap = eff > 0 ? (targetHourly / (eff / 100.0)) : targetHourly;
            double pitch = reqCap > 0 ? (3600.0 / reqCap) : 41.1;

            List<LineRequirementDTO.StationRequirementItem> stationItems = new ArrayList<>();
            List<LineRequirementDTO.MachineRequirementItem> machineItems = new ArrayList<>();
            String bottleneckStation = "S04";

            if (design != null) {
                List<BalanceWorkstation> workstations = balanceWorkstationRepository.findByLineDesignIdOrderByStationIndexAsc(design.getId());
                if (!workstations.isEmpty()) {
                    for (BalanceWorkstation ws : workstations) {
                        if (ws.getIsBottleneck()) {
                            bottleneckStation = ws.getStationCode();
                        }
                        if (ws.getOperations() != null && !ws.getOperations().isEmpty()) {
                            for (var op : ws.getOperations()) {
                                stationItems.add(LineRequirementDTO.StationRequirementItem.builder()
                                        .stationIndex(ws.getStationIndex())
                                        .stationCode(ws.getStationCode())
                                        .operationId(op.getOperation().getId())
                                        .operationCode(op.getOperation().getOperationCode())
                                        .operationName(op.getOperation().getName())
                                        .section(op.getBulletinLine() != null ? op.getBulletinLine().getSection() : "MAIN_ASSEMBLY")
                                        .operationSmv(op.getOperationSmv())
                                        .requiredMachineType(op.getMachineType() != null ? op.getMachineType() : ws.getPrimaryMachineType())
                                        .requiredSkillLevel(op.getBulletinLine() != null && op.getBulletinLine().getSkillRatingRequired() != null ? op.getBulletinLine().getSkillRatingRequired() : 3)
                                        .isParallelizable(op.getBulletinLine() != null ? op.getBulletinLine().getIsParallelizable() : true)
                                        .splitAllowed(op.getIsSplit())
                                        .designedCycleTimeSecs(ws.getEffectiveTimeSecs())
                                        .build());
                            }
                        } else {
                            stationItems.add(LineRequirementDTO.StationRequirementItem.builder()
                                    .stationIndex(ws.getStationIndex())
                                    .stationCode(ws.getStationCode())
                                    .operationId(1L)
                                    .operationCode("OP-GEN")
                                    .operationName("General Assembly")
                                    .section("MAIN_ASSEMBLY")
                                    .operationSmv(0.65)
                                    .requiredMachineType(ws.getPrimaryMachineType())
                                    .requiredSkillLevel(3)
                                    .isParallelizable(true)
                                    .splitAllowed(false)
                                    .designedCycleTimeSecs(ws.getEffectiveTimeSecs())
                                    .build());
                        }
                    }

                    if (design.getMachines() != null) {
                        for (LineDesignMachine m : design.getMachines()) {
                            machineItems.add(LineRequirementDTO.MachineRequirementItem.builder()
                                    .machineType(m.getMachineType())
                                    .requiredQty(m.getRequiredQty())
                                    .availableQty(m.getAvailableQty())
                                    .shortageQty(Math.max(0, m.getRequiredQty() - m.getAvailableQty()))
                                    .build());
                        }
                    }
                }
            }
            
            if (stationItems.isEmpty() && bulletin != null && bulletin.getLines() != null && !bulletin.getLines().isEmpty()) {
                int stIdx = 1;
                for (BulletinLine bl : bulletin.getLines()) {
                    stationItems.add(LineRequirementDTO.StationRequirementItem.builder()
                            .stationIndex(stIdx)
                            .stationCode("S" + String.format("%02d", stIdx++))
                            .operationId(bl.getOperation().getId())
                            .operationCode(bl.getOperation().getOperationCode())
                            .operationName(bl.getOperation().getName())
                            .section(bl.getSection() != null ? bl.getSection() : "MAIN_ASSEMBLY")
                            .operationSmv(bl.getSmv() != null ? bl.getSmv().doubleValue() : 0.45)
                            .requiredMachineType(bl.getMachineType() != null ? bl.getMachineType() : "Single Needle Lockstitch")
                            .requiredSkillLevel(bl.getSkillRatingRequired() != null ? bl.getSkillRatingRequired() : 3)
                            .isParallelizable(bl.getIsParallelizable() != null ? bl.getIsParallelizable() : true)
                            .splitAllowed(bl.getSplitAllowed() != null ? bl.getSplitAllowed() : false)
                            .designedCycleTimeSecs((bl.getSmv() != null ? bl.getSmv().doubleValue() : 0.45) * 60.0)
                            .build());
                }
            }

            double totalSmv = stationItems.stream().mapToDouble(s -> s.getOperationSmv() != null ? s.getOperationSmv() : 0.0).sum();

            results.add(LineRequirementDTO.builder()
                    .lineId(line.getId())
                    .lineCode(line.getLineCode())
                    .lineName(line.getLineName())
                    .lineType(line.getLineType())
                    .orderId(order != null ? order.getId() : null)
                    .orderNo(order != null ? order.getOrderNo() : "ORD-GEN")
                    .styleNo(order != null && order.getStyle() != null ? order.getStyle().getStyleNo() : "STYLE-GEN")
                    .bulletinId(bulletin != null ? bulletin.getId() : null)
                    .bulletinCode(bulletin != null ? bulletin.getBulletinCode() : "OB-GEN")
                    .bulletinRevision(bulletin != null ? bulletin.getRevisionNumber() : 1)
                    .targetPiecesPerHour(targetHourly)
                    .customerTaktSecs(takt)
                    .designedPitchSecs(pitch)
                    .designedManpower(design != null ? design.getTotalOperators() : line.getOperatorCount())
                    .plannedLineEfficiency(eff)
                    .totalSmvMinutes(totalSmv)
                    .workstationCount(stationItems.isEmpty() ? line.getWorkstationCount() : stationItems.size())
                    .stations(stationItems)
                    .machines(machineItems)
                    .currentBottleneckStation(bottleneckStation)
                    .status("READY")
                    .build());
        }

        return results;
    }
}
