package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.planning.entity.LineDayOutput;
import com.qtech.linebalancing.planning.repository.LineDayOutputRepository;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;

/**
 * Actual output per line, style and day. A supervisor's day-end entry wins; otherwise the output is worked out
 * from the recorded production runs the same way Planned Lines does it: each station's cumulative good pieces
 * (matched by operation) flow through the line, so finished garments = the lowest station that has records.
 * Daily output = finished garments up to that day − up to the day before. Runs of an order count on the line
 * of that order's line plan.
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class ActualProductionService {

    public static final String SOURCE_DAY_END = "DAY_END";
    public static final String SOURCE_RUNS = "RUNS";

    private final EntityManager em;
    private final LineDayOutputRepository dayOutputRepository;

    public record Key(Long lineId, Long styleId, LocalDate date) {
    }

    public record Actual(int quantity, String source, Integer tailors, Integer helpers, String remarks) {
    }

    /** Actual output in [from, to], keyed by line + style + date */
    public Map<Key, Actual> actuals(LocalDate from, LocalDate to) {
        Map<Key, Actual> result = new HashMap<>();
        runsOutput(from, to).forEach((key, qty) -> {
            if (qty > 0) result.put(key, new Actual(qty, SOURCE_RUNS, null, null, null));
        });
        for (LineDayOutput o : dayOutputRepository.findBetween(from, to)) {
            result.put(new Key(o.getLine().getId(), o.getStyle().getId(), o.getOutputDate()),
                    new Actual(o.getOutputQty(), SOURCE_DAY_END, o.getTailors(), o.getHelpers(), o.getRemarks()));
        }
        return result;
    }

    /** Finished garments per line + style + day in [from, to], from the recorded production runs only */
    public Map<Key, Integer> runsOutput(LocalDate from, LocalDate to) {
        // Good pieces per order, operation and day, up to 'to' (earlier days are needed for the cumulative flow)
        List<Object[]> rows = em.createQuery(
                        "SELECT p.order.id, p.operation.id, p.logDate, COALESCE(SUM(p.goodQty), 0) FROM PieceProductionLog p " +
                                "WHERE p.logDate <= :to AND p.order IS NOT NULL AND p.operation IS NOT NULL " +
                                "GROUP BY p.order.id, p.operation.id, p.logDate", Object[].class)
                .setParameter("to", to)
                .getResultList();
        if (rows.isEmpty()) return Map.of();

        Map<Long, Map<Long, TreeMap<LocalDate, Long>>> byOrder = new HashMap<>();
        for (Object[] r : rows) {
            byOrder.computeIfAbsent((Long) r[0], k -> new HashMap<>())
                    .computeIfAbsent((Long) r[1], k -> new TreeMap<>())
                    .merge((LocalDate) r[2], ((Number) r[3]).longValue(), Long::sum);
        }

        // Each order's first line plan gives its line and stations; the order gives the style
        List<Object[]> plans = em.createQuery(
                        "SELECT lp.id, o.id, l.id, s.id FROM LinePlan lp JOIN lp.order o JOIN lp.line l JOIN o.style s " +
                                "WHERE o.id IN :orderIds ORDER BY lp.id", Object[].class)
                .setParameter("orderIds", byOrder.keySet())
                .getResultList();
        Map<Long, Object[]> planByOrder = new LinkedHashMap<>();
        for (Object[] p : plans) planByOrder.putIfAbsent((Long) p[1], p);
        if (planByOrder.isEmpty()) return Map.of();

        List<Long> planIds = planByOrder.values().stream().map(p -> (Long) p[0]).toList();
        Map<Long, Set<Long>> stationOps = new HashMap<>();
        for (Object[] a : em.createQuery(
                        "SELECT a.linePlan.id, op.id, bop.id FROM LinePlanAssignment a LEFT JOIN a.operation op " +
                                "LEFT JOIN a.bulletinLine b LEFT JOIN b.operation bop WHERE a.linePlan.id IN :planIds", Object[].class)
                .setParameter("planIds", planIds)
                .getResultList()) {
            Long opId = a[1] != null ? (Long) a[1] : (Long) a[2];
            if (opId != null) stationOps.computeIfAbsent((Long) a[0], k -> new HashSet<>()).add(opId);
        }

        Map<Key, Integer> out = new HashMap<>();
        planByOrder.forEach((orderId, plan) -> {
            Set<Long> ops = stationOps.getOrDefault((Long) plan[0], Set.of());
            if (ops.isEmpty()) return;
            Long lineId = (Long) plan[2];
            Long styleId = (Long) plan[3];
            Map<Long, TreeMap<LocalDate, Long>> perOp = byOrder.get(orderId);

            TreeSet<LocalDate> days = new TreeSet<>();
            ops.forEach(op -> { if (perOp.containsKey(op)) days.addAll(perOp.get(op).keySet()); });
            if (days.isEmpty()) return;

            Map<Long, Long> cumulative = new HashMap<>();
            long previousFinished = 0;
            for (LocalDate day : days) {
                for (Long op : ops) {
                    TreeMap<LocalDate, Long> series = perOp.get(op);
                    if (series != null && series.containsKey(day)) cumulative.merge(op, series.get(day), Long::sum);
                }
                long finished = cumulative.values().stream().filter(v -> v > 0).mapToLong(Long::longValue).min().orElse(0);
                long daily = Math.max(0, finished - previousFinished);
                previousFinished = Math.max(previousFinished, finished);
                if (daily > 0 && !day.isBefore(from)) {
                    out.merge(new Key(lineId, styleId, day), (int) daily, Integer::sum);
                }
            }
        });
        return out;
    }
}
