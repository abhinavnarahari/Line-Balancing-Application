package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.JobOrder;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;

public interface JobOrderRepository extends JpaRepository<JobOrder, Long> {
    @Query("SELECT j FROM JobOrder j JOIN FETCH j.style LEFT JOIN FETCH j.order ORDER BY j.releaseDate DESC NULLS LAST, j.joNumber")
    List<JobOrder> findAllWithDetails();

    Optional<JobOrder> findByJoNumberIgnoreCase(String joNumber);

    boolean existsByJoNumberIgnoreCaseAndIdNot(String joNumber, Long id);
}
