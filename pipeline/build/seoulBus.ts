import { dayTypes, type LineKind } from "../../src/network/format.ts";
import { readSeoulBusRoutes, readSeoulBusStops, type SeoulBusRoute, type SeoulBusStop } from "../collect/seoulBus.ts";
import { estimateMinutes, traceRun, type BusRun } from "./busRun.ts";
import { parseFirst, parseLast } from "./clock.ts";
import { keepServed } from "./passThrough.ts";
import type { FrequencySchedule, Schedule, Stop } from "./schedule.ts";

/** 공항버스·관광버스·한강버스는 집에 가는 버스로 보지 않는다. */
const KINDS: Record<string, LineKind> = {
  "2": "마을",
  "3": "간선",
  "4": "지선",
  "5": "순환",
  "6": "광역",
  "15": "심야"
};

/** 회차지에서 이보다 오래 서 있으면 다른 차로 본다. */
const MAX_LAYOVER = 25;

/** 기점의 막차 기록이 노선 정보보다 이만큼 넘게 늦으면, 중간에서 출발한 다른 차가 섞인 것으로 본다. */
const MAX_LATER_THAN_LISTED = 15;

export async function buildSeoulBus(dir: string): Promise<Schedule> {
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };
  const skipped: string[] = [];

  for (const route of await readSeoulBusRoutes(dir)) {
    const kind = KINDS[route.routeType];
    if (!kind) continue;
    const rows = await readSeoulBusStops(dir, route.busRouteId);
    const stops = rows.map(toStop);
    const patterns = toPatterns(route, kind, rows).flatMap((pattern) => keepServed(pattern, stops) ?? []);
    if (patterns.length === 0) skipped.push(route.busRouteNm);
    schedule.frequencies.push(...patterns);
    schedule.stops.push(...stops);
  }

  console.log(`서울버스: 운행 ${schedule.frequencies.length}개, 시각을 알 수 없어 뺀 노선 ${skipped.join(" ") || "없음"}`);
  return schedule;
}

function toStop(row: SeoulBusStop): Stop {
  return { id: row.station, name: row.stationNm, lat: Number(row.gpsY), lon: Number(row.gpsX) };
}

function toPatterns(route: SeoulBusRoute, kind: LineKind, rows: SeoulBusStop[]): FrequencySchedule[] {
  const turn = rows.findIndex((row) => row.transYn === "Y");
  const halves = turn < 0 ? [rows] : [rows.slice(0, turn + 1), rows.slice(turn + 1)];
  const runs = halves.filter((half) => half.length > 1).map((half) => traceHalf(route, kind, half));

  const [out, back] = runs;
  const listed = parseLast(route.lastBusTm.slice(8, 12));
  if (out && listed !== null && out.last > listed + MAX_LATER_THAN_LISTED) out.last = listed;
  if (out && back) {
    const layover = back.last - (out.last + out.minutes.at(-1)!);
    if (layover >= 0 && layover <= MAX_LAYOVER) {
      const resume = out.minutes.at(-1)! + layover;
      const joined = {
        ...out,
        stops: [...out.stops, ...back.stops],
        minutes: [...out.minutes, ...back.minutes.map((minute) => resume + minute)],
        orders: [...out.orders!, ...back.orders!],
        turn
      };
      return [joined];
    }
  }
  return runs.filter((run) => run !== null);
}

function traceHalf(route: SeoulBusRoute, kind: LineKind, rows: SeoulBusStop[]): FrequencySchedule | null {
  const expected = estimateMinutes(rows.map(toStop));
  const first = traceRun(rows.map((row) => parseFirst(row.beginTm)), expected);
  // 8146처럼 첫차도 막차도 그날 새벽인 버스가 있다. 노선 정보의 두 시각이 같은 날이면 막차를 다음 날로 넘기지 않는다.
  const parse = route.firstBusTm.slice(0, 8) === route.lastBusTm.slice(0, 8) ? parseFirst : parseLast;
  const last = kind === "심야" ? lastNightBus(route, first) : traceRun(rows.map((row) => parse(row.lastTm)), expected);
  if (!last) return null;
  return {
    line: route.busRouteNm,
    kind,
    route: `S${route.busRouteId}`,
    days: dayTypes,
    stops: rows.map((row) => row.station),
    orders: rows.map((row) => Number(row.seq)),
    minutes: last.minutes,
    first: Math.min(first?.start ?? last.start, last.start),
    last: last.start,
    every: Number(route.term)
  };
}

/**
 * 정류소별 막차 시각은 새벽 3시에 끊어서 집계된다. 그 뒤로도 다니는 심야버스는
 * 첫차의 통과 시각에서 소요시간을 얻고, 기점 막차 시각은 노선 정보에서 가져온다.
 */
function lastNightBus(route: SeoulBusRoute, first: BusRun | null): BusRun | null {
  const last = parseLast(route.lastBusTm.slice(8, 12));
  return first && last !== null ? { ...first, start: last } : null;
}
