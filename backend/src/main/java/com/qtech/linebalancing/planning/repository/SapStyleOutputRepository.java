package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.SapStyleOutput;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface SapStyleOutputRepository extends JpaRepository<SapStyleOutput, Long> {
    @Query("SELECT s FROM SapStyleOutput s JOIN FETCH s.style WHERE s.outputDate BETWEEN :from AND :to ORDER BY s.outputDate")
    List<SapStyleOutput> findBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);

    Optional<SapStyleOutput> findByOutputDateAndUnitCodeAndStyle_Id(LocalDate date, String unitCode, Long styleId);
}
