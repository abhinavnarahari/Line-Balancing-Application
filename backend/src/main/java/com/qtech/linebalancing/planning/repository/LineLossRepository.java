package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.LineLoss;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;

public interface LineLossRepository extends JpaRepository<LineLoss, Long> {
    @Query("SELECT l FROM LineLoss l JOIN FETCH l.line LEFT JOIN FETCH l.style WHERE l.lossDate BETWEEN :from AND :to ORDER BY l.lossDate DESC, l.line.lineCode")
    List<LineLoss> findBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);
}
