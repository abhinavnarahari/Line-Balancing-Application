package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.auth.service.CurrentUser;
import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.common.exception.ResourceNotFoundException;
import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.line.repository.SewingLineRepository;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.entity.LineDayOutput;
import com.qtech.linebalancing.planning.entity.LineLoss;
import com.qtech.linebalancing.planning.entity.MrpLine;
import com.qtech.linebalancing.planning.entity.ProductionPlanEntry;
import com.qtech.linebalancing.planning.repository.LineDayOutputRepository;
import com.qtech.linebalancing.planning.repository.LineLossRepository;
import com.qtech.linebalancing.planning.repository.MrpLineRepository;
import com.qtech.linebalancing.planning.repository.PlanningMonthRepository;
import com.qtech.linebalancing.planning.repository.ProductionPlanEntryRepository;
import com.qtech.linebalancing.planning.service.ActualProductionService.Key;
import com.qtech.linebalancing.style.entity.Style;
import com.qtech.linebalancing.style.repository.StyleRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

/** Day-end line output (supervisor) and production losses. */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class LineDayOutputService {

    private final LineDayOutputRepository outputRepository;
    private final LineLossRepository lossRepository;
    private final ProductionPlanEntryRepository entryRepository;
    private final PlanningMonthRepository monthRepository;
    private final MrpLineRepository mrpLineRepository;
    private final SewingLineRepository lineRepository;
    private final StyleRepository styleRepository;
    private final ActualProductionService actualService;

    /** One row per line + style that was planned, recorded or entered on the date */
    public List<LineDayOutputRow> getDay(LocalDate date) {
        Map<Key, LineDayOutputRow> rows = new LinkedHashMap<>();
        Map<Long, SewingLine> lines = new HashMap<>();
        lineRepository.findAll().forEach(l -> lines.put(l.getId(), l));
        Map<Long, Style> styles = new HashMap<>();

        for (ProductionPlanEntry e : entryRepository.findByPlanDate(date)) {
            styles.putIfAbsent(e.getStyle().getId(), e.getStyle());
            LineDayOutputRow r = rows.computeIfAbsent(new Key(e.getLine().getId(), e.getStyle().getId(), date), k -> blankRow(k));
            r.setPlannedQty((r.getPlannedQty() == null ? 0 : r.getPlannedQty()) + e.getPlannedQty());
        }
        actualService.runsOutput(date, date).forEach((k, qty) -> rows.computeIfAbsent(k, this::blankRow).setRunsQty(qty));
        for (LineDayOutput o : outputRepository.findBetween(date, date)) {
            styles.putIfAbsent(o.getStyle().getId(), o.getStyle());
            LineDayOutputRow r = rows.computeIfAbsent(new Key(o.getLine().getId(), o.getStyle().getId(), date), this::blankRow);
            r.setId(o.getId());
            r.setOutputQty(o.getOutputQty());
            r.setTailors(o.getTailors());
            r.setHelpers(o.getHelpers());
            r.setRemarks(o.getRemarks());
            r.setEnteredBy(o.getEnteredBy());
        }

        Map<Long, BigDecimal> smvByStyle = smvByStyle(date);
        List<LineDayOutputRow> result = new ArrayList<>();
        rows.forEach((k, r) -> {
            SewingLine line = lines.get(k.lineId());
            Style style = styles.computeIfAbsent(k.styleId(), id -> styleRepository.findById(id).orElse(null));
            if (line == null || style == null) return;
            r.setLineCode(line.getLineCode());
            r.setLineName(line.getLineName());
            r.setUnitCode(line.getUnitCode());
            r.setSupervisorName(line.getSupervisorName());
            r.setStyleNo(style.getStyleNo());
            Integer qty = r.getOutputQty() != null ? r.getOutputQty() : r.getRunsQty();
            r.setEfficiencyPercent(FulfilmentService.dayEfficiency(qty, r.getTailors(), smvByStyle.get(k.styleId()), line));
            result.add(r);
        });
        result.sort(Comparator.comparing(LineDayOutputRow::getLineCode).thenComparing(LineDayOutputRow::getStyleNo));
        return result;
    }

    @Transactional
    public LineDayOutputRow save(LineDayOutputRequest request) {
        if (request.getDate().isAfter(LocalDate.now())) {
            throw new BusinessRuleException("Output can't be entered for a future date.");
        }
        SewingLine line = lineRepository.findById(request.getLineId())
                .orElseThrow(() -> new ResourceNotFoundException("Line", "id", request.getLineId()));
        Style style = styleRepository.findById(request.getStyleId())
                .orElseThrow(() -> new ResourceNotFoundException("Style", "id", request.getStyleId()));
        if (request.getOutputQty() > 0 && (request.getTailors() == null || request.getTailors() == 0)) {
            throw new BusinessRuleException("Enter the number of tailors who worked, so the efficiency can be worked out.");
        }
        LineDayOutput o = outputRepository.findByOutputDateAndLine_IdAndStyle_Id(request.getDate(), line.getId(), style.getId())
                .orElseGet(() -> LineDayOutput.builder().outputDate(request.getDate()).line(line).style(style).build());
        o.setOutputQty(request.getOutputQty());
        o.setTailors(request.getTailors());
        o.setHelpers(request.getHelpers());
        o.setRemarks(PlanningMonthService.blankToNull(request.getRemarks()));
        o.setEnteredBy(CurrentUser.name());
        outputRepository.save(o);
        return getDay(request.getDate()).stream()
                .filter(r -> r.getLineId().equals(line.getId()) && r.getStyleId().equals(style.getId()))
                .findFirst().orElse(null);
    }

    /** Removes a day-end entry; the line's output falls back to the recorded production runs */
    @Transactional
    public void delete(Long id) {
        outputRepository.delete(outputRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Day-end output", "id", id)));
    }

    public List<LossResponse> getLosses(LocalDate from, LocalDate to) {
        if (to.isBefore(from)) throw new BusinessRuleException("The 'to' date can't be before the 'from' date.");
        return lossRepository.findBetween(from, to).stream().map(LineDayOutputService::toLossResponse).toList();
    }

    @Transactional
    public LossResponse saveLoss(LossRequest request) {
        if (request.getDate().isAfter(LocalDate.now())) {
            throw new BusinessRuleException("A loss can't be recorded for a future date.");
        }
        String reason = request.getReason().trim().toUpperCase(Locale.ROOT);
        if (!LineLoss.REASONS.contains(reason)) {
            throw new BusinessRuleException("Unknown loss reason '" + request.getReason() + "'.");
        }
        if ((request.getLostQty() == null || request.getLostQty() == 0) && (request.getLostMinutes() == null || request.getLostMinutes() == 0)) {
            throw new BusinessRuleException("Enter the pieces lost, the minutes lost, or both.");
        }
        SewingLine line = lineRepository.findById(request.getLineId())
                .orElseThrow(() -> new ResourceNotFoundException("Line", "id", request.getLineId()));
        Style style = request.getStyleId() == null ? null : styleRepository.findById(request.getStyleId())
                .orElseThrow(() -> new ResourceNotFoundException("Style", "id", request.getStyleId()));
        LineLoss loss = lossRepository.save(LineLoss.builder().lossDate(request.getDate()).line(line).style(style)
                .reason(reason).lostQty(request.getLostQty()).lostMinutes(request.getLostMinutes())
                .remarks(PlanningMonthService.blankToNull(request.getRemarks())).enteredBy(CurrentUser.name()).build());
        return toLossResponse(loss);
    }

    @Transactional
    public void deleteLoss(Long id) {
        lossRepository.delete(lossRepository.findById(id).orElseThrow(() -> new ResourceNotFoundException("Loss", "id", id)));
    }

    private Map<Long, BigDecimal> smvByStyle(LocalDate date) {
        Map<Long, BigDecimal> smv = new HashMap<>();
        monthRepository.findContaining(date).ifPresent(m -> {
            for (MrpLine line : mrpLineRepository.findByMonthId(m.getId())) {
                if (line.getSmv() != null) smv.putIfAbsent(line.getStyle().getId(), line.getSmv());
            }
        });
        return smv;
    }

    private LineDayOutputRow blankRow(Key k) {
        return LineDayOutputRow.builder().date(k.date()).lineId(k.lineId()).styleId(k.styleId()).build();
    }

    private static LossResponse toLossResponse(LineLoss l) {
        return LossResponse.builder().id(l.getId()).date(l.getLossDate()).lineId(l.getLine().getId())
                .lineCode(l.getLine().getLineCode())
                .styleId(l.getStyle() != null ? l.getStyle().getId() : null)
                .styleNo(l.getStyle() != null ? l.getStyle().getStyleNo() : null)
                .reason(l.getReason()).lostQty(l.getLostQty()).lostMinutes(l.getLostMinutes())
                .remarks(l.getRemarks()).enteredBy(l.getEnteredBy()).build();
    }
}
