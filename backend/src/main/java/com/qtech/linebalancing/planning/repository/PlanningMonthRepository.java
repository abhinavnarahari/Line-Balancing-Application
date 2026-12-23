package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.PlanningMonth;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface PlanningMonthRepository extends JpaRepository<PlanningMonth, Long> {
    List<PlanningMonth> findAllByOrderByStartDateDesc();

    boolean existsByCodeIgnoreCase(String code);

    boolean existsByCodeIgnoreCaseAndIdNot(String code, Long id);

    /** Months whose date range overlaps [start, end], other than the given one (pass -1 to exclude none) */
    @Query("SELECT m FROM PlanningMonth m WHERE m.startDate <= :end AND m.endDate >= :start AND m.id <> :excludeId")
    List<PlanningMonth> findOverlapping(@Param("start") LocalDate start, @Param("end") LocalDate end, @Param("excludeId") Long excludeId);

    @Query("SELECT m FROM PlanningMonth m WHERE m.startDate <= :date AND m.endDate >= :date")
    Optional<PlanningMonth> findContaining(@Param("date") LocalDate date);
}
