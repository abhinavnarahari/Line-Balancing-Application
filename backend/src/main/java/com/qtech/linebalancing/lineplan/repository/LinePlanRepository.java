package com.qtech.linebalancing.lineplan.repository;

import com.qtech.linebalancing.lineplan.entity.LinePlan;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public interface LinePlanRepository extends JpaRepository<LinePlan, Long> {
    /** One plan per order (unique index from V70); oldest first keeps the result deterministic for legacy duplicates. */
    Optional<LinePlan> findFirstByOrderIdOrderByIdAsc(Long orderId);
    boolean existsByOrderId(Long orderId);
    void deleteByOrderId(Long orderId);
    /** Plans of a line in a given status (e.g. "active" = released to the floor), newest first. */
    java.util.List<LinePlan> findByLine_IdAndStatusOrderByIdDesc(Long lineId, String status);
}
