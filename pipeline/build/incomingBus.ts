import { readIncomingBusRoutes, readSeoulBusStops } from "../collect/seoulBus.ts";
import { traceRun, type BusRun } from "./busRun.ts";
import { parseLast } from "./clock.ts";

/** 노선 번호로 찾는, 막차가 지나는 정류소와 시각(분). 지나는 순서대로 있고 번호는 모두 서울시 것이다. */
export type LastTimes = Record<string, [station: string, time: number | null][]>;

/** 막차가 기점을 떠나는 시각이 지역 자료보다 이만큼 넘게 이르거나 늦으면, 다른 차의 시각이 적힌 것으로 본다. */
const MAX_EARLIER = 30;
const MAX_LATER = 15;

/** 서울시는 서울에 들어오는 경기·인천 버스도 정류소마다 막차 시각을 공개한다. */
export async function readLastTimes(dir: string): Promise<{ lastTimes: LastTimes }> {
  const lastTimes: LastTimes = {};
  for (const { busRouteId } of await readIncomingBusRoutes(dir)) {
    const rows = await readSeoulBusStops(dir, busRouteId);
    lastTimes[busRouteId] = rows.map(({ station, lastTm }) => [station, parseLast(lastTm)]);
  }
  return { lastTimes };
}

/**
 * 공개된 시각으로 이은 막차 한 대. stations는 지역 자료에 적힌 정류소라 서울시 자료와 조금 다를 수 있다.
 * 시각이 없거나, 지역 자료에 적힌 기점 막차(listed)와 너무 다르면 null
 */
export function traceLastRun(
  published: LastTimes[string] | undefined,
  stations: readonly string[],
  expected: readonly number[],
  listed: number
): BusRun | null {
  if (!published) return null;
  let next = 0;
  const times = stations.map((station) => {
    const found = published.findIndex(([id], i) => i >= next && id === station);
    if (found < 0) return null;
    next = found + 1;
    return published[found][1];
  });
  const run = traceRun(times, expected);
  return run && run.start >= listed - MAX_EARLIER && run.start <= listed + MAX_LATER ? run : null;
}
