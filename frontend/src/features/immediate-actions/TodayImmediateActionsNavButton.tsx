import { useState, useEffect, useMemo } from "react";
import { Link, useLocation } from "react-router-dom";
import { operatorsApi, type Operator } from "../operators/api";
import { shiftsApi as shiftApi } from "../shifts/api";
import { shiftAssignmentApi, type ShiftAssignment } from "../shift-assignments/api";
import { attendanceApi, type AttendanceRecord } from "../attendance/api";
import { toLocalDateString } from "../../utils/date";
import { usePolling } from "../../utils/usePolling";

export function TodayImmediateActionsNavButton() {
  const location = useLocation();
  const [currentTime, setCurrentTime] = useState(new Date());
  const [operators, setOperators] = useState<Operator[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<ShiftAssignment[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  // True when the last refresh could not load everything: the count is then unknown, never "Clear"
  const [loadFailedNow, setLoadFailedNow] = useState(false);

  // Clock ticker
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadNavData = async () => {
    try {
      const todayStr = toLocalDateString();
      const [opsData, shiftsData, assignmentsData, attData] = await Promise.allSettled([
        operatorsApi.getOperators(),
        shiftApi.getShifts(true),
        shiftAssignmentApi.getAssignments(),
        attendanceApi.getAttendanceByDate(todayStr),
      ]);

      if (opsData.status === "fulfilled") setOperators(opsData.value || []);
      if (shiftsData.status === "fulfilled") setShifts(shiftsData.value || []);
      if (assignmentsData.status === "fulfilled") setAssignments(assignmentsData.value || []);
      if (attData.status === "fulfilled") setAttendanceRecords(attData.value || []);
      setLoadFailedNow([opsData, shiftsData, assignmentsData, attData].some(r => r.status === "rejected"));
    } catch (err) {
      console.error("Failed to load nav immediate actions count:", err);
    }
  };

  useEffect(() => {
    loadNavData();
  }, []);
  // Shown on every page: roster/shift data changes rarely, so poll gently (paused while hidden)
  usePolling(loadNavData, 60000);

  // Compute overdue count (>5 mins past shift start and unmarked)
  const criticalCount = useMemo(() => {
    const todayStr = toLocalDateString(currentTime);
    const activeOps = operators.filter(o => o.active !== false);
    const activeShifts = shifts.filter(s => s.active !== false);
    if (activeOps.length === 0 || activeShifts.length === 0) return 0;

    const nowMs = currentTime.getTime();
    let count = 0;

    activeOps.forEach(op => {
      const assign = assignments.find(
        a => String(a.operatorId) === String(op.id) &&
             (!a.effectiveTo || a.effectiveTo >= todayStr) &&
             (!a.effectiveFrom || a.effectiveFrom <= todayStr)
      );
      const shift = (assign ? activeShifts.find(s => String(s.id) === String(assign.shiftId)) : null) || activeShifts[0];
      if (!shift) return;

      const [sh, sm] = (shift.startTime || "07:00").split(":").map(Number);
      const shiftStartToday = new Date(
        currentTime.getFullYear(),
        currentTime.getMonth(),
        currentTime.getDate(),
        sh || 7,
        sm || 0,
        0,
        0
      );

      const elapsedMs = nowMs - shiftStartToday.getTime();
      const elapsedMinutes = Math.floor(elapsedMs / (1000 * 60));

      const record = attendanceRecords.find(
        r => String(r.operatorId) === String(op.id) && r.attendanceDate === todayStr
      );

      // If marked Present on-time, Half-day, or On-leave, skip
      if (record?.status === "PRESENT" || record?.status === "HALF_DAY" || record?.status === "ON_LEAVE") {
        return;
      }

      // If marked LATE in attendance -> count as critical escalation!
      if (record?.status === "LATE") {
        count++;
        return;
      }

      // If UNMARKED -> count if >5 mins past shift start
      if (elapsedMinutes >= 5) {
        count++;
      }
    });

    return count;
  }, [operators, shifts, assignments, attendanceRecords, currentTime]);

  const isActive = location.pathname === "/immediate-actions";
  const hasCritical = criticalCount > 0;

  return (
    <Link
      to="/immediate-actions"
      className={`group relative inline-flex items-center gap-2 h-9 px-3 rounded-xl text-xs font-bold transition-all duration-200 border cursor-pointer ${
        isActive
          ? "bg-[#FAF2EC] text-[#9C5B3C] border-[#9C5B3C] shadow-xs"
          : hasCritical
          ? "bg-[#FFF6F4] text-[#B83A3A] border-[#F2D2CC] hover:bg-[#FDEEEC] hover:border-[#E8B4AA] shadow-2xs"
          : "bg-white text-[#221912] border-[#E6DDCE] hover:bg-[#FAF7F2] hover:border-[#9C5B3C]/50 shadow-2xs"
      }`}
      title="Open Today's Immediate Actions (>5m Unmarked Attendance Escalations)"
    >
      <span className="relative flex h-2 w-2 shrink-0">
        {hasCritical ? (
          <>
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
          </>
        ) : (
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
        )}
      </span>

      <span className="tracking-tight font-bold whitespace-nowrap hidden md:inline">
        Immediate Actions
      </span>

      {loadFailedNow && !hasCritical ? (
        <span className="inline-flex items-center px-1.5 py-0.2 rounded-md text-[9.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200" title="Could not load today's attendance data; the count is unknown">
          ?
        </span>
      ) : hasCritical ? (
        <span className="inline-flex items-center px-1.5 py-0.2 rounded-md text-[10px] font-mono font-bold bg-rose-100 text-rose-800 border border-rose-200">
          {criticalCount}
        </span>
      ) : (
        <span className="inline-flex items-center px-1.5 py-0.2 rounded-md text-[9.5px] font-bold bg-[#F3F5F2] text-[#77876F] border border-[#d4decb]">
          Clear
        </span>
      )}
    </Link>
  );
}
