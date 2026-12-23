package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.PlanRelease;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface PlanReleaseRepository extends JpaRepository<PlanRelease, Long> {
    @Query("SELECT r FROM PlanRelease r JOIN FETCH r.order LEFT JOIN FETCH r.linePlan WHERE r.month.id = :monthId")
    List<PlanRelease> findByMonthId(@Param("monthId") Long monthId);
}
