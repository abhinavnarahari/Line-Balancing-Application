package com.qtech.linebalancing.planning.repository;

import com.qtech.linebalancing.planning.entity.MrpLine;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface MrpLineRepository extends JpaRepository<MrpLine, Long> {
    @Query("SELECT m FROM MrpLine m JOIN FETCH m.style WHERE m.month.id = :monthId ORDER BY m.unitCode, m.style.styleNo")
    List<MrpLine> findByMonthId(@Param("monthId") Long monthId);

    long countByMonth_Id(Long monthId);

    @Modifying
    @Query("DELETE FROM MrpLine m WHERE m.month.id = :monthId AND m.unitCode = :unitCode")
    int deleteByMonthIdAndUnitCode(@Param("monthId") Long monthId, @Param("unitCode") String unitCode);

    @Modifying
    @Query("DELETE FROM MrpLine m WHERE m.month.id = :monthId")
    int deleteByMonthId(@Param("monthId") Long monthId);
}
