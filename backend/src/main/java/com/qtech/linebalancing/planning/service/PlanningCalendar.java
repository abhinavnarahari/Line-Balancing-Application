package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.planning.entity.PlanningMonth;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Working-day arithmetic of a planning month. */
public final class PlanningCalendar {

    private PlanningCalendar() {
    }

    /** Dates in the month's range, minus Sundays (when off) and holidays, in order */
    public static List<LocalDate> workingDates(PlanningMonth month, Collection<LocalDate> holidays) {
        Set<LocalDate> off = new HashSet<>(holidays);
        List<LocalDate> dates = new ArrayList<>();
        for (LocalDate d = month.getStartDate(); !d.isAfter(month.getEndDate()); d = d.plusDays(1)) {
            if (month.isSundayOff() && d.getDayOfWeek() == DayOfWeek.SUNDAY) continue;
            if (off.contains(d)) continue;
            dates.add(d);
        }
        return dates;
    }

    /** Planned days used for the allocation: the override, else the number of working days */
    public static int plannedDays(PlanningMonth month, List<LocalDate> workingDates) {
        Integer override = month.getPlannedDays();
        return override != null && override > 0 ? override : workingDates.size();
    }

    /** Working days from the start of the month up to and including asOf (capped at the planned days) */
    public static int workedDays(List<LocalDate> workingDates, LocalDate asOf, int plannedDays) {
        int n = 0;
        for (LocalDate d : workingDates) if (!d.isAfter(asOf)) n++;
        return Math.min(n, plannedDays);
    }
}
