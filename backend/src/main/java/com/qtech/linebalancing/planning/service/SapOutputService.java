package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.planning.dto.PlanningDtos.SapOutputResponse;
import com.qtech.linebalancing.planning.dto.PlanningDtos.SapRow;
import com.qtech.linebalancing.planning.entity.SapStyleOutput;
import com.qtech.linebalancing.planning.repository.SapStyleOutputRepository;
import com.qtech.linebalancing.style.entity.Style;
import com.qtech.linebalancing.style.repository.StyleRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;

/** Style-wise output reported by SAP, imported to tally against the line totals. */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class SapOutputService {

    private final SapStyleOutputRepository sapRepository;
    private final StyleRepository styleRepository;

    public List<SapOutputResponse> get(LocalDate from, LocalDate to) {
        if (to.isBefore(from)) throw new BusinessRuleException("The 'to' date can't be before the 'from' date.");
        return sapRepository.findBetween(from, to).stream().map(s -> SapOutputResponse.builder().id(s.getId())
                .date(s.getOutputDate()).unitCode(s.getUnitCode()).styleId(s.getStyle().getId())
                .styleNo(s.getStyle().getStyleNo()).quantity(s.getQuantity()).build()).toList();
    }

    /** Adds or replaces the SAP quantity of each date + unit + style. Every row is checked first. */
    @Transactional
    public int importRows(List<SapRow> rows) {
        Map<String, Style> styles = new HashMap<>();
        styleRepository.findAll().forEach(s -> styles.put(s.getStyleNo().trim().toUpperCase(Locale.ROOT), s));
        List<String> errors = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        LocalDate today = LocalDate.now();
        for (int i = 0; i < rows.size(); i++) {
            SapRow r = rows.get(i);
            String where = "Row " + (r.getRowNumber() != null ? r.getRowNumber() : i + 1);
            String styleNo = r.getStyleNo() == null ? "" : r.getStyleNo().trim();
            if (r.getDate() == null) errors.add(where + ": Date is missing or not a date.");
            else if (r.getDate().isAfter(today)) errors.add(where + ": Date " + r.getDate() + " is in the future.");
            if (styleNo.isEmpty()) errors.add(where + ": Style is missing.");
            else if (!styles.containsKey(styleNo.toUpperCase(Locale.ROOT))) errors.add(where + ": Style " + styleNo + " is not in the style master.");
            if (r.getQuantity() == null || r.getQuantity() < 0) errors.add(where + ": Quantity must be 0 or more.");
            if (!seen.add(r.getDate() + "|" + unit(r) + "|" + styleNo.toUpperCase(Locale.ROOT))) {
                errors.add(where + ": Style " + styleNo + " on " + r.getDate() + " is listed twice.");
            }
        }
        if (!errors.isEmpty()) {
            throw new BusinessRuleException("Nothing was imported. Fix these rows and try again: "
                    + String.join(" ", errors.subList(0, Math.min(15, errors.size())))
                    + (errors.size() > 15 ? " …and " + (errors.size() - 15) + " more." : ""));
        }
        for (SapRow r : rows) {
            Style style = styles.get(r.getStyleNo().trim().toUpperCase(Locale.ROOT));
            SapStyleOutput s = sapRepository.findByOutputDateAndUnitCodeAndStyle_Id(r.getDate(), unit(r), style.getId())
                    .orElseGet(() -> SapStyleOutput.builder().outputDate(r.getDate()).unitCode(unit(r)).style(style).build());
            s.setQuantity(r.getQuantity());
            sapRepository.save(s);
        }
        return rows.size();
    }

    @Transactional
    public void delete(Long id) {
        sapRepository.deleteById(id);
    }

    private static String unit(SapRow r) {
        return r.getUnitCode() == null ? "" : r.getUnitCode().trim().toUpperCase(Locale.ROOT);
    }
}
