package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.PlanningHoliday;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface PlanningHolidayRepository extends JpaRepository<PlanningHoliday, Long> {
    List<PlanningHoliday> findByMonth_IdOrderByHolidayDateAsc(Long monthId);

    @Modifying
    @Query("DELETE FROM PlanningHoliday h WHERE h.month.id = :monthId")
    void deleteByMonthId(@Param("monthId") Long monthId);
}
