package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.LineDayOutput;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface LineDayOutputRepository extends JpaRepository<LineDayOutput, Long> {
    @Query("SELECT o FROM LineDayOutput o JOIN FETCH o.line JOIN FETCH o.style WHERE o.outputDate BETWEEN :from AND :to ORDER BY o.outputDate, o.line.lineCode")
    List<LineDayOutput> findBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);

    Optional<LineDayOutput> findByOutputDateAndLine_IdAndStyle_Id(LocalDate date, Long lineId, Long styleId);
}
