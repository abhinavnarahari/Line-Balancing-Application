package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.common.exception.ResourceNotFoundException;
import com.qtech.linebalancing.planning.dto.PlanningDtos.HolidayDto;
import com.qtech.linebalancing.planning.dto.PlanningDtos.MonthRequest;
import com.qtech.linebalancing.planning.dto.PlanningDtos.MonthResponse;
import com.qtech.linebalancing.planning.entity.PlanningHoliday;
import com.qtech.linebalancing.planning.entity.PlanningMonth;
import com.qtech.linebalancing.planning.repository.MrpLineRepository;
import com.qtech.linebalancing.planning.repository.PlanningHolidayRepository;
import com.qtech.linebalancing.planning.repository.PlanningMonthRepository;
import com.qtech.linebalancing.planning.repository.ProductionPlanEntryRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class PlanningMonthService {

    private final PlanningMonthRepository monthRepository;
    private final PlanningHolidayRepository holidayRepository;
    private final MrpLineRepository mrpLineRepository;
    private final ProductionPlanEntryRepository entryRepository;

    public List<MonthResponse> getAll() {
        return monthRepository.findAllByOrderByStartDateDesc().stream().map(this::toResponse).toList();
    }

    public MonthResponse getById(Long id) {
        return toResponse(findOrThrow(id));
    }

    public PlanningMonth findOrThrow(Long id) {
        return monthRepository.findById(id).orElseThrow(() -> new ResourceNotFoundException("Planning month", "id", id));
    }

    public List<LocalDate> holidays(Long monthId) {
        return holidayRepository.findByMonth_IdOrderByHolidayDateAsc(monthId).stream().map(PlanningHoliday::getHolidayDate).toList();
    }

    public List<LocalDate> workingDates(PlanningMonth month) {
        return PlanningCalendar.workingDates(month, holidays(month.getId()));
    }

    @Transactional
    public MonthResponse create(MonthRequest request) {
        String code = request.getCode().trim();
        if (monthRepository.existsByCodeIgnoreCase(code)) {
            throw new BusinessRuleException("A planning month with code '" + code + "' already exists.");
        }
        validate(request, -1L);
        PlanningMonth month = PlanningMonth.builder().code(code).build();
        apply(month, request);
        month = monthRepository.save(month);
        saveHolidays(month, request.getHolidays());
        return toResponse(month);
    }

    @Transactional
    public MonthResponse update(Long id, MonthRequest request) {
        PlanningMonth month = findOrThrow(id);
        String code = request.getCode().trim();
        if (monthRepository.existsByCodeIgnoreCaseAndIdNot(code, id)) {
            throw new BusinessRuleException("A planning month with code '" + code + "' already exists.");
        }
        validate(request, id);
        month.setCode(code);
        apply(month, request);
        month = monthRepository.save(month);
        holidayRepository.deleteByMonthId(id);
        holidayRepository.flush();
        saveHolidays(month, request.getHolidays());
        return toResponse(month);
    }

    /** Deletes the month with its holidays, MRP rows and line plan (day-end outputs and job orders are kept) */
    @Transactional
    public void delete(Long id) {
        monthRepository.delete(findOrThrow(id));
    }

    private void validate(MonthRequest r, Long excludeId) {
        if (r.getEndDate().isBefore(r.getStartDate())) {
            throw new BusinessRuleException("The end date can't be before the start date.");
        }
        if (ChronoUnit.DAYS.between(r.getStartDate(), r.getEndDate()) > 61) {
            throw new BusinessRuleException("A planning month can cover at most 62 days.");
        }
        List<PlanningMonth> overlapping = monthRepository.findOverlapping(r.getStartDate(), r.getEndDate(), excludeId);
        if (!overlapping.isEmpty()) {
            PlanningMonth o = overlapping.get(0);
            throw new BusinessRuleException("These dates overlap planning month " + o.getCode() + " (" + o.getStartDate()
                    + " to " + o.getEndDate() + "). Each day can belong to only one planning month.");
        }
        Set<LocalDate> seen = new HashSet<>();
        if (r.getHolidays() != null) {
            for (HolidayDto h : r.getHolidays()) {
                if (h.getDate().isBefore(r.getStartDate()) || h.getDate().isAfter(r.getEndDate())) {
                    throw new BusinessRuleException("Holiday " + h.getDate() + " is outside the month's dates.");
                }
                if (!seen.add(h.getDate())) {
                    throw new BusinessRuleException("Holiday " + h.getDate() + " is listed twice.");
                }
            }
        }
    }

    private void apply(PlanningMonth month, MonthRequest r) {
        month.setName(blankToNull(r.getName()));
        month.setStartDate(r.getStartDate());
        month.setEndDate(r.getEndDate());
        month.setPlannedDays(r.getPlannedDays());
        month.setSundayOff(r.getSundayOff() == null || r.getSundayOff());
        month.setOverPlanPercent(r.getOverPlanPercent() != null ? r.getOverPlanPercent() : BigDecimal.ZERO);
        if (r.getStatus() != null) month.setStatus(r.getStatus());
        month.setNotes(blankToNull(r.getNotes()));
    }

    private void saveHolidays(PlanningMonth month, List<HolidayDto> holidays) {
        if (holidays == null) return;
        for (HolidayDto h : holidays) {
            holidayRepository.save(PlanningHoliday.builder().month(month).holidayDate(h.getDate())
                    .description(blankToNull(h.getDescription())).build());
        }
    }

    public MonthResponse toResponse(PlanningMonth m) {
        List<PlanningHoliday> holidays = holidayRepository.findByMonth_IdOrderByHolidayDateAsc(m.getId());
        List<LocalDate> working = PlanningCalendar.workingDates(m, holidays.stream().map(PlanningHoliday::getHolidayDate).toList());
        int plannedDays = PlanningCalendar.plannedDays(m, working);
        long allocation = mrpLineRepository.findByMonthId(m.getId()).stream().mapToLong(l -> (long) l.perDayAllocation() * plannedDays).sum();
        return MonthResponse.builder()
                .id(m.getId())
                .code(m.getCode())
                .name(m.getName())
                .startDate(m.getStartDate())
                .endDate(m.getEndDate())
                .plannedDaysOverride(m.getPlannedDays())
                .plannedDays(plannedDays)
                .workingDays(working.size())
                .calendarDays((int) ChronoUnit.DAYS.between(m.getStartDate(), m.getEndDate()) + 1)
                .sundayOff(m.isSundayOff())
                .overPlanPercent(m.getOverPlanPercent())
                .status(m.getStatus())
                .notes(m.getNotes())
                .holidays(holidays.stream().map(h -> new HolidayDto(h.getHolidayDate(), h.getDescription())).toList())
                .workingDates(working)
                .mrpLineCount(mrpLineRepository.countByMonth_Id(m.getId()))
                .mrpAllocation(allocation)
                .planEntryCount(entryRepository.countByMonth_Id(m.getId()))
                .plannedQuantity(entryRepository.sumPlannedQtyByMonthId(m.getId()))
                .build();
    }

    static String blankToNull(String value) {
        return value == null || value.trim().isEmpty() ? null : value.trim();
    }
}
