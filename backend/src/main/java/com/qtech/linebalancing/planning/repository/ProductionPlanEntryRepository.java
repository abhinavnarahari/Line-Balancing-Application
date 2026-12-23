package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.ProductionPlanEntry;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface ProductionPlanEntryRepository extends JpaRepository<ProductionPlanEntry, Long> {
    @Query("SELECT e FROM ProductionPlanEntry e JOIN FETCH e.line JOIN FETCH e.style WHERE e.month.id = :monthId ORDER BY e.line.lineCode, e.planDate")
    List<ProductionPlanEntry> findByMonthId(@Param("monthId") Long monthId);

    Optional<ProductionPlanEntry> findByMonth_IdAndLine_IdAndStyle_IdAndPlanDate(Long monthId, Long lineId, Long styleId, LocalDate planDate);

    long countByMonth_Id(Long monthId);

    @Query("SELECT COALESCE(SUM(e.plannedQty), 0) FROM ProductionPlanEntry e WHERE e.month.id = :monthId")
    long sumPlannedQtyByMonthId(@Param("monthId") Long monthId);

    @Query("SELECT e FROM ProductionPlanEntry e JOIN FETCH e.line JOIN FETCH e.style WHERE e.planDate = :date")
    List<ProductionPlanEntry> findByPlanDate(@Param("date") LocalDate date);
}
