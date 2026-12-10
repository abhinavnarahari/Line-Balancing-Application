/*
 * Finished garments of an order so far = end-of-line output: each station's cumulative good pieces (all operators,
 * matched by operation), pushed through the line in station order with flowThroughStations (a station can't pass on
 * more than it received; stations with no records are "not recorded", not blockages). Future-dated runs are ignored.
 * This is the same figure Planned Lines shows as "actual output till date".
 */
import type { PieceProductionLog } from "../production-logs/api";
import { flowThroughStations } from "./stationFlow";

export function finishedGarmentsForOrder(
  logs: Pick<PieceProductionLog, "operationId" | "goodQty" | "logDate" | "orderId">[],
  /** operation id of each station, in station (sequence) order */
  stationOperationIds: (string | number)[],
  orderId: string | number,
  today: string,
): number {
  if (stationOperationIds.length === 0) return 0;
  const goodByOperation = new Map<string, number>();
  for (const log of logs) {
    if (String(log.orderId ?? "") !== String(orderId)) continue;
    if (log.logDate && log.logDate.slice(0, 10) > today) continue; // a future-dated run is not output yet
    const key = String(log.operationId);
    goodByOperation.set(key, (goodByOperation.get(key) || 0) + (Number(log.goodQty) || 0));
  }
  const flow = flowThroughStations(stationOperationIds.map(id => goodByOperation.get(String(id)) || 0));
  return flow.good[flow.good.length - 1] || 0;
}
