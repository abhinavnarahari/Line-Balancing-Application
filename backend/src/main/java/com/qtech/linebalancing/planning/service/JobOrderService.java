package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.common.exception.ResourceNotFoundException;
import com.qtech.linebalancing.order.entity.Order;
import com.qtech.linebalancing.order.repository.OrderRepository;
import com.qtech.linebalancing.planning.dto.PlanningDtos.JobOrderImportResult;
import com.qtech.linebalancing.planning.dto.PlanningDtos.JobOrderRequest;
import com.qtech.linebalancing.planning.dto.PlanningDtos.JobOrderResponse;
import com.qtech.linebalancing.planning.entity.JobOrder;
import com.qtech.linebalancing.planning.repository.JobOrderRepository;
import com.qtech.linebalancing.style.entity.Style;
import com.qtech.linebalancing.style.repository.StyleRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

/** Job orders released to production and their material status (cut, printed, in the supermarket, issued to the line). */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class JobOrderService {

    private final JobOrderRepository jobOrderRepository;
    private final StyleRepository styleRepository;
    private final OrderRepository orderRepository;

    public List<JobOrderResponse> getAll() {
        return jobOrderRepository.findAllWithDetails().stream().map(JobOrderService::toResponse).toList();
    }

    @Transactional
    public JobOrderResponse create(JobOrderRequest request) {
        if (jobOrderRepository.findByJoNumberIgnoreCase(request.getJoNumber().trim()).isPresent()) {
            throw new BusinessRuleException("Job order " + request.getJoNumber().trim() + " already exists.");
        }
        JobOrder jo = new JobOrder();
        apply(jo, request, lookups());
        return toResponse(jobOrderRepository.save(jo));
    }

    @Transactional
    public JobOrderResponse update(Long id, JobOrderRequest request) {
        JobOrder jo = findOrThrow(id);
        if (jobOrderRepository.existsByJoNumberIgnoreCaseAndIdNot(request.getJoNumber().trim(), id)) {
            throw new BusinessRuleException("Job order " + request.getJoNumber().trim() + " already exists.");
        }
        apply(jo, request, lookups());
        return toResponse(jobOrderRepository.save(jo));
    }

    @Transactional
    public JobOrderResponse updateStatus(Long id, String status) {
        JobOrder jo = findOrThrow(id);
        jo.setStatus(checkStatus(status));
        return toResponse(jobOrderRepository.save(jo));
    }

    @Transactional
    public void delete(Long id) {
        jobOrderRepository.delete(findOrThrow(id));
    }

    /** Creates new JOs and updates existing ones (matched by JO number). Every row is checked first. */
    @Transactional
    public JobOrderImportResult importRows(List<JobOrderRequest> rows) {
        Lookups lookups = lookups();
        List<String> errors = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < rows.size(); i++) {
            JobOrderRequest r = rows.get(i);
            String where = "Row " + (r.getRowNumber() != null ? r.getRowNumber() : i + 1);
            try {
                if (!seen.add(r.getJoNumber().trim().toUpperCase(Locale.ROOT))) {
                    throw new BusinessRuleException("JO " + r.getJoNumber().trim() + " is listed twice.");
                }
                apply(new JobOrder(), r, lookups);
            } catch (BusinessRuleException e) {
                errors.add(where + ": " + e.getMessage());
            }
        }
        if (!errors.isEmpty()) {
            throw new BusinessRuleException("Nothing was imported. Fix these rows and try again: "
                    + String.join(" ", errors.subList(0, Math.min(15, errors.size())))
                    + (errors.size() > 15 ? " …and " + (errors.size() - 15) + " more." : ""));
        }
        int created = 0, updated = 0;
        for (JobOrderRequest r : rows) {
            Optional<JobOrder> existing = jobOrderRepository.findByJoNumberIgnoreCase(r.getJoNumber().trim());
            JobOrder jo = existing.orElseGet(JobOrder::new);
            if (existing.isPresent() && (r.getStatus() == null || r.getStatus().isBlank())) r.setStatus(jo.getStatus());
            apply(jo, r, lookups);
            jobOrderRepository.save(jo);
            if (existing.isPresent()) updated++; else created++;
        }
        return JobOrderImportResult.builder().created(created).updated(updated).build();
    }

    private record Lookups(Map<String, Style> styles, Map<String, Order> orders) {
    }

    private Lookups lookups() {
        Map<String, Style> styles = new HashMap<>();
        styleRepository.findAll().forEach(s -> styles.put(s.getStyleNo().trim().toUpperCase(Locale.ROOT), s));
        Map<String, Order> orders = new HashMap<>();
        orderRepository.findAll().forEach(o -> orders.put(o.getOrderNo().trim().toUpperCase(Locale.ROOT), o));
        return new Lookups(styles, orders);
    }

    private void apply(JobOrder jo, JobOrderRequest r, Lookups lookups) {
        String styleNo = r.getStyleNo() == null ? "" : r.getStyleNo().trim();
        Style style = lookups.styles().get(styleNo.toUpperCase(Locale.ROOT));
        if (style == null) throw new BusinessRuleException("Style " + styleNo + " is not in the style master.");
        Order order = null;
        String orderNo = PlanningMonthService.blankToNull(r.getOrderNo());
        if (orderNo != null) {
            order = lookups.orders().get(orderNo.toUpperCase(Locale.ROOT));
            if (order == null) throw new BusinessRuleException("Production order " + orderNo + " was not found.");
            if (order.getStyle() != null && !order.getStyle().getId().equals(style.getId())) {
                throw new BusinessRuleException("Production order " + orderNo + " is for style " + order.getStyle().getStyleNo()
                        + ", not " + styleNo + ".");
            }
        }
        if (r.getQuantity() == null || r.getQuantity() < 1) throw new BusinessRuleException("Quantity must be at least 1.");
        jo.setJoNumber(r.getJoNumber().trim());
        jo.setStyle(style);
        jo.setOrder(order);
        String unit = PlanningMonthService.blankToNull(r.getUnitCode());
        jo.setUnitCode(unit == null ? null : unit.toUpperCase(Locale.ROOT));
        jo.setPlant(PlanningMonthService.blankToNull(r.getPlant()));
        jo.setMaterial(PlanningMonthService.blankToNull(r.getMaterial()));
        jo.setOrderType(PlanningMonthService.blankToNull(r.getOrderType()));
        jo.setQuantity(r.getQuantity());
        jo.setReleaseDate(r.getReleaseDate());
        jo.setStatus(r.getStatus() == null || r.getStatus().isBlank() ? "RELEASED" : checkStatus(r.getStatus()));
        jo.setRemarks(PlanningMonthService.blankToNull(r.getRemarks()));
    }

    private static String checkStatus(String status) {
        String s = status == null ? "" : status.trim().toUpperCase(Locale.ROOT).replace(' ', '_');
        if (!JobOrder.STATUSES.contains(s)) {
            throw new BusinessRuleException("Status must be one of " + String.join(", ", JobOrder.STATUSES) + ".");
        }
        return s;
    }

    private JobOrder findOrThrow(Long id) {
        return jobOrderRepository.findById(id).orElseThrow(() -> new ResourceNotFoundException("Job order", "id", id));
    }

    private static JobOrderResponse toResponse(JobOrder j) {
        return JobOrderResponse.builder().id(j.getId()).joNumber(j.getJoNumber())
                .styleId(j.getStyle().getId()).styleNo(j.getStyle().getStyleNo())
                .orderId(j.getOrder() != null ? j.getOrder().getId() : null)
                .orderNo(j.getOrder() != null ? j.getOrder().getOrderNo() : null)
                .unitCode(j.getUnitCode()).plant(j.getPlant()).material(j.getMaterial()).orderType(j.getOrderType())
                .quantity(j.getQuantity()).releaseDate(j.getReleaseDate()).status(j.getStatus()).remarks(j.getRemarks())
                .build();
    }
}
