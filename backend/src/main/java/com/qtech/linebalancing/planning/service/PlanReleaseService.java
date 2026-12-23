package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.auth.service.CurrentUser;
import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.lineplan.entity.LinePlan;
import com.qtech.linebalancing.lineplan.repository.LinePlanRepository;
import com.qtech.linebalancing.operationbulletin.entity.OperationBulletin;
import com.qtech.linebalancing.operationbulletin.repository.OperationBulletinRepository;
import com.qtech.linebalancing.order.entity.Order;
import com.qtech.linebalancing.order.repository.OrderRepository;
import com.qtech.linebalancing.planning.dto.PlanningDtos.ReleaseKey;
import com.qtech.linebalancing.planning.dto.PlanningDtos.ReleaseRequest;
import com.qtech.linebalancing.planning.dto.PlanningDtos.ReleaseResult;
import com.qtech.linebalancing.planning.dto.PlanningDtos.ReleaseRow;
import com.qtech.linebalancing.planning.entity.MrpLine;
import com.qtech.linebalancing.planning.entity.PlanRelease;
import com.qtech.linebalancing.planning.entity.PlanningMonth;
import com.qtech.linebalancing.planning.entity.ProductionPlanEntry;
import com.qtech.linebalancing.planning.repository.MrpLineRepository;
import com.qtech.linebalancing.planning.repository.PlanReleaseRepository;
import com.qtech.linebalancing.planning.repository.ProductionPlanEntryRepository;
import com.qtech.linebalancing.shift.entity.Shift;
import com.qtech.linebalancing.shift.repository.ShiftRepository;
import com.qtech.linebalancing.style.entity.Style;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;

/**
 * Releases the monthly line × date plan to Planned Lines & Balancing.
 * <p>
 * Planned Balancing keeps one line plan per production order and takes the line's daily pace from the order's
 * quantity and delivery date, so each line × style of the month gets its own order (e.g. M1-9928-LINE-01: quantity =
 * the line's month plan, delivery = its last planned day) and a draft line plan on that line. The IE then assigns
 * operators, balances and releases the plan to the floor as usual. Releasing again updates the order's quantity and
 * dates and the plan's target; operators, shift and the plan's status are left as the IE set them.
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class PlanReleaseService {

    static final String STATE_NOT_RELEASED = "NOT_RELEASED";
    static final String STATE_UP_TO_DATE = "UP_TO_DATE";
    static final String STATE_CHANGED = "CHANGED";
    static final String STATE_NO_BULLETIN = "NO_BULLETIN";
    static final String STATE_REMOVED = "REMOVED";

    /** Bulletin statuses that may be planned, best first (same rule as the Planned Balancing page). */
    private static final Map<OperationBulletin.Status, Integer> BULLETIN_RANK = Map.of(
            OperationBulletin.Status.PUBLISHED, 0,
            OperationBulletin.Status.RELEASED, 0,
            OperationBulletin.Status.APPROVED, 1,
            OperationBulletin.Status.UNDER_REVIEW, 2,
            OperationBulletin.Status.DRAFT, 2);

    private final PlanningMonthService monthService;
    private final ProductionPlanEntryRepository entryRepository;
    private final MrpLineRepository mrpLineRepository;
    private final PlanReleaseRepository releaseRepository;
    private final OrderRepository orderRepository;
    private final LinePlanRepository linePlanRepository;
    private final OperationBulletinRepository bulletinRepository;
    private final ShiftRepository shiftRepository;

    /** Planned line × style rows of the month, plus earlier releases no longer in the plan. */
    private record Group(SewingLine line, Style style, int qty, int days, LocalDate first, LocalDate last) {
        int dailyTarget() {
            return days == 0 ? 0 : (int) Math.round((double) qty / days);
        }
    }

    public List<ReleaseRow> preview(Long monthId) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        return buildRows(month, groups(monthId), releasesByKey(monthId), bulletinsByStyle());
    }

    @Transactional
    public ReleaseResult release(Long monthId, ReleaseRequest request) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        Map<String, Group> groups = groups(monthId);
        if (groups.isEmpty()) {
            throw new BusinessRuleException("There is nothing planned in " + month.getCode() + " yet. Plan the lines first.");
        }
        Map<String, PlanRelease> releases = releasesByKey(monthId);
        Map<Long, OperationBulletin> bulletins = bulletinsByStyle();

        List<String> keys;
        boolean all = request == null || request.getRows() == null || request.getRows().isEmpty();
        if (all) {
            keys = new ArrayList<>(groups.keySet());
        } else {
            keys = new ArrayList<>();
            for (ReleaseKey k : request.getRows()) {
                String key = key(k.getLineId(), k.getStyleId());
                if (!groups.containsKey(key)) {
                    throw new BusinessRuleException("Line " + k.getLineId() + " has nothing planned for style "
                            + k.getStyleId() + " in " + month.getCode() + ".");
                }
                if (!keys.contains(key)) keys.add(key);
            }
        }

        Shift shift = null;
        int created = 0, updated = 0, skipped = 0;
        List<String> messages = new ArrayList<>();
        Map<Long, MrpLine> mrpByStyle = mrpByStyle(monthId);
        for (String key : keys) {
            Group g = groups.get(key);
            String label = g.line().getLineCode() + " · " + g.style().getStyleNo();
            OperationBulletin bulletin = bulletins.get(g.style().getId());
            if (bulletin == null) {
                skipped++;
                messages.add(label + ": style " + g.style().getStyleNo() + " has no operation bulletin. "
                        + "Create one in Operation Bulletins, then release again.");
                continue;
            }
            PlanRelease release = releases.get(key);
            if (release != null && STATE_UP_TO_DATE.equals(state(g, release, bulletin))) {
                continue; // nothing changed since the last release
            }
            if (shift == null) shift = defaultShift();

            boolean isNew = release == null;
            Order order = isNew ? newOrder(month, g) : release.getOrder();
            updateOrder(order, g, isNew, messages, label);
            order = orderRepository.save(order);

            LinePlan plan = release != null && release.getLinePlan() != null
                    ? release.getLinePlan()
                    : linePlanRepository.findFirstByOrderIdOrderByIdAsc(order.getId()).orElse(null);
            if (plan == null) {
                MrpLine mrp = mrpByStyle.get(g.style().getId());
                plan = LinePlan.builder().order(order).shift(shift).line(g.line()).allowance(0)
                        .plannedEfficiency(mrp != null && mrp.getEfficiencyPercent() != null
                                ? mrp.getEfficiencyPercent().doubleValue() : 80.0)
                        .targetOutput(Math.max(1, g.dailyTarget())).status("draft").build();
            } else {
                plan.setLine(g.line());
                plan.setTargetOutput(Math.max(1, g.dailyTarget()));
            }
            plan = linePlanRepository.save(plan);

            if (isNew) {
                release = PlanRelease.builder().month(month).line(g.line()).style(g.style()).order(order).build();
                created++;
            } else {
                updated++;
            }
            release.setLinePlan(plan);
            release.setReleasedQty(g.qty());
            release.setDailyTarget(g.dailyTarget());
            release.setReleasedBy(CurrentUser.name());
            release.setUpdatedAt(java.time.LocalDateTime.now());
            releases.put(key, releaseRepository.save(release));
        }
        releaseRepository.flush();

        return ReleaseResult.builder().created(created).updated(updated).skipped(skipped).messages(messages)
                .rows(buildRows(month, groups, releases, bulletins)).build();
    }

    /* ── helpers ─────────────────────────────────────────────────────────── */

    private Order newOrder(PlanningMonth month, Group g) {
        String base = (month.getCode() + "-" + g.style().getStyleNo() + "-" + g.line().getLineCode())
                .replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
        if (base.length() > 46) base = base.substring(0, 46);
        String orderNo = base;
        for (int n = 2; orderRepository.existsByOrderNoIgnoreCase(orderNo); n++) orderNo = base + "-" + n;
        return Order.builder().orderNo(orderNo).style(g.style()).color("Assorted")
                .orderType(Order.OrderType.SINGLE_COLOR).status(Order.Status.PLANNED)
                .orderDate(g.first()).build();
    }

    private void updateOrder(Order order, Group g, boolean isNew, List<String> messages, String label) {
        if (order.getOrderDate() == null || g.first().isBefore(order.getOrderDate())) order.setOrderDate(g.first());
        order.setDeliveryDate(g.last());
        order.setPlannedCompletionDate(g.last());
        if (isNew || order.getSizeLines() == null || order.getSizeLines().isEmpty()) {
            order.setTotalQuantity(g.qty());
        } else if (!Objects.equals(order.getTotalQuantity(), g.qty())) {
            messages.add(label + ": order " + order.getOrderNo() + " has colour/size quantities, so its quantity ("
                    + order.getTotalQuantity() + ") was left as it is; the plan now has " + g.qty() + ".");
        }
    }

    private Shift defaultShift() {
        return shiftRepository.findByActiveOrderByShiftCodeAsc(true).stream().findFirst()
                .orElseThrow(() -> new BusinessRuleException("There is no active shift. Add one in Settings → Shifts first."));
    }

    private Map<String, Group> groups(Long monthId) {
        Map<String, Group> out = new LinkedHashMap<>();
        for (ProductionPlanEntry e : entryRepository.findByMonthId(monthId)) {
            if (e.getPlannedQty() == null || e.getPlannedQty() <= 0) continue;
            String key = key(e.getLine().getId(), e.getStyle().getId());
            Group g = out.get(key);
            if (g == null) {
                out.put(key, new Group(e.getLine(), e.getStyle(), e.getPlannedQty(), 1, e.getPlanDate(), e.getPlanDate()));
            } else {
                out.put(key, new Group(g.line(), g.style(), g.qty() + e.getPlannedQty(), g.days() + 1,
                        e.getPlanDate().isBefore(g.first()) ? e.getPlanDate() : g.first(),
                        e.getPlanDate().isAfter(g.last()) ? e.getPlanDate() : g.last()));
            }
        }
        return out;
    }

    private Map<String, PlanRelease> releasesByKey(Long monthId) {
        Map<String, PlanRelease> out = new LinkedHashMap<>();
        for (PlanRelease r : releaseRepository.findByMonthId(monthId)) {
            out.put(key(r.getLine().getId(), r.getStyle().getId()), r);
        }
        return out;
    }

    /** The bulletin Planned Balancing would use for each style: published/released, then approved, then draft. */
    private Map<Long, OperationBulletin> bulletinsByStyle() {
        Map<Long, OperationBulletin> best = new HashMap<>();
        for (OperationBulletin b : bulletinRepository.findAll()) {
            Integer rank = BULLETIN_RANK.get(b.getStatus());
            if (rank == null || b.getStyles() == null) continue;
            for (Style s : b.getStyles()) {
                OperationBulletin current = best.get(s.getId());
                if (current == null || compareBulletins(b, current) < 0) best.put(s.getId(), b);
            }
        }
        return best;
    }

    private static int compareBulletins(OperationBulletin a, OperationBulletin b) {
        int c = Integer.compare(BULLETIN_RANK.get(a.getStatus()), BULLETIN_RANK.get(b.getStatus()));
        if (c != 0) return c;
        c = Integer.compare(nz(b.getRevisionNumber()), nz(a.getRevisionNumber()));
        if (c != 0) return c;
        c = Integer.compare(nz(b.getVersion()), nz(a.getVersion()));
        if (c != 0) return c;
        return Long.compare(b.getId() == null ? 0 : b.getId(), a.getId() == null ? 0 : a.getId());
    }

    private Map<Long, MrpLine> mrpByStyle(Long monthId) {
        Map<Long, MrpLine> out = new HashMap<>();
        for (MrpLine m : mrpLineRepository.findByMonthId(monthId)) out.putIfAbsent(m.getStyle().getId(), m);
        return out;
    }

    private static String state(Group g, PlanRelease r, OperationBulletin bulletin) {
        if (r == null) return bulletin == null ? STATE_NO_BULLETIN : STATE_NOT_RELEASED;
        if (r.getLinePlan() == null) return bulletin == null ? STATE_NO_BULLETIN : STATE_CHANGED;
        Order o = r.getOrder();
        boolean same = Objects.equals(r.getReleasedQty(), g.qty())
                && Objects.equals(r.getDailyTarget(), g.dailyTarget())
                && Objects.equals(o.getDeliveryDate(), g.last())
                && r.getLinePlan().getLine() != null && Objects.equals(r.getLinePlan().getLine().getId(), g.line().getId());
        return same ? STATE_UP_TO_DATE : (bulletin == null ? STATE_NO_BULLETIN : STATE_CHANGED);
    }

    private List<ReleaseRow> buildRows(PlanningMonth month, Map<String, Group> groups, Map<String, PlanRelease> releases,
                                       Map<Long, OperationBulletin> bulletins) {
        List<ReleaseRow> rows = new ArrayList<>();
        for (Map.Entry<String, Group> en : groups.entrySet()) {
            Group g = en.getValue();
            PlanRelease r = releases.get(en.getKey());
            OperationBulletin b = bulletins.get(g.style().getId());
            String state = state(g, r, b);
            ReleaseRow row = baseRow(g.line(), g.style(), r, b);
            row.setPlannedQty(g.qty());
            row.setPlannedDays(g.days());
            row.setFirstDate(g.first());
            row.setLastDate(g.last());
            row.setDailyTarget(g.dailyTarget());
            row.setState(state);
            row.setMessage(switch (state) {
                case STATE_NO_BULLETIN -> "Style " + g.style().getStyleNo() + " has no operation bulletin yet.";
                case STATE_CHANGED -> "The plan changed since it was released. Release again to update.";
                case STATE_UP_TO_DATE -> "In Planned Balancing.";
                default -> "Not released yet.";
            });
            rows.add(row);
        }
        for (Map.Entry<String, PlanRelease> en : releases.entrySet()) {
            if (groups.containsKey(en.getKey())) continue;
            PlanRelease r = en.getValue();
            ReleaseRow row = baseRow(r.getLine(), r.getStyle(), r, bulletins.get(r.getStyle().getId()));
            row.setPlannedQty(0);
            row.setPlannedDays(0);
            row.setDailyTarget(0);
            row.setState(STATE_REMOVED);
            row.setMessage("No longer in " + month.getCode() + "'s plan. Its order " + r.getOrder().getOrderNo()
                    + " is still in Production Orders.");
            rows.add(row);
        }
        rows.sort(Comparator.comparing((ReleaseRow x) -> x.getLineCode() == null ? "" : x.getLineCode())
                .thenComparing(x -> x.getFirstDate() == null ? LocalDate.MAX : x.getFirstDate()));
        return rows;
    }

    private static ReleaseRow baseRow(SewingLine line, Style style, PlanRelease r, OperationBulletin b) {
        ReleaseRow row = ReleaseRow.builder().lineId(line.getId()).lineCode(line.getLineCode()).lineName(line.getLineName())
                .styleId(style.getId()).styleNo(style.getStyleNo()).build();
        if (b != null) {
            row.setBulletinId(b.getId());
            row.setBulletinCode(b.getBulletinCode());
            row.setBulletinStatus(b.getStatus().name());
        }
        if (r != null) {
            row.setOrderId(r.getOrder().getId());
            row.setOrderNo(r.getOrder().getOrderNo());
            row.setReleasedQty(r.getReleasedQty());
            row.setReleasedDailyTarget(r.getDailyTarget());
            row.setReleasedBy(r.getReleasedBy());
            row.setReleasedAt(r.getUpdatedAt());
            if (r.getLinePlan() != null) {
                row.setLinePlanId(r.getLinePlan().getId());
                row.setLinePlanStatus(r.getLinePlan().getStatus());
                row.setShiftId(r.getLinePlan().getShift() != null ? r.getLinePlan().getShift().getId() : null);
            }
        }
        return row;
    }

    private static String key(Long lineId, Long styleId) {
        return lineId + ":" + styleId;
    }

    private static int nz(Integer v) {
        return v == null ? 0 : v;
    }
}
