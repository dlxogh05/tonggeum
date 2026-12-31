import { dayTypes, type DayType, type LineKind } from "../../src/network/format.ts";
import { hours, tonightAt } from "../../src/plan/clock.ts";
import { readSeoulBusRoutes, readSeoulBusStops, type SeoulBusRoute, type SeoulBusStop } from "../collect/seoulBus.ts";
import { estimateMinutes, traceRun, type BusRun } from "./busRun.ts";
import { parseFirst, parseLast } from "./clock.ts";
import { keepServed, keepStops } from "./passThrough.ts";
import type { FrequencySchedule, Schedule, Stop } from "./schedule.ts";
import { lateRun, usualEvery } from "./yearEnd.ts";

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

/** 정류장에 공개된 막차보다 이만큼 넘게 늦게 지나가게 되면, 막차가 거기에는 서지 않는 것으로 본다. */
const MAX_LATER_THAN_STOP = 5;

/** 막차가 서지 않는 정류장이 이만큼은 돼야 그 앞차를 따로 싣는다. 이보다 적으면 옆 정류장에서 타면 된다. */
const MIN_EARLIER_STOPS = 2;

/** kept는 지난번에 만든 시각표. 정류장 시각은 하루치라서, 이번에 받은 요일만 바꾸고 다른 요일은 지난번 것을 둔다. */
export async function buildSeoulBus(dir: string, collectedAt: Date, kept: Schedule | null): Promise<Schedule> {
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };
  const skipped: string[] = [];
  const day = observedDay(collectedAt);
  if (!day) console.log("서울버스: 어느 요일의 시각인지 알 수 없어 처음 보는 노선만 싣는다");
  const keptRuns = Map.groupBy(kept?.frequencies ?? [], ({ route }) => route);

  for (const route of await readSeoulBusRoutes(dir)) {
    const kind = KINDS[route.routeType];
    if (!kind) continue;
    const rows = await readSeoulBusStops(dir, route.busRouteId);
    const stops = rows.map(toStop);
    const lastTimes = kind === "심야" ? new Map<number, number>() : readLastTimes(route, rows);
    const patterns = toPatterns(route, kind, rows, day ?? "weekday")
      .flatMap((pattern) => splitLastRun(pattern, lastTimes))
      .flatMap((pattern) => keepServed(pattern, stops) ?? []);
    if (patterns.length === 0) skipped.push(route.busRouteNm);
    const late = patterns.length > 0 && lateRun(route, patterns[0]);
    const runs = late ? [...patterns, late] : patterns;
    const known = keptRuns.get(`S${route.busRouteId}`) ?? [];
    schedule.frequencies.push(...(day || known.length === 0 ? replaceDay(known, runs, day ?? "weekday") : known));
    schedule.stops.push(...stops);
  }
  // 이번에 받은 노선에서는 빠졌어도 지난번 운행이 서는 정류장은 남긴다.
  const served = new Set(schedule.frequencies.flatMap(({ stops }) => stops));
  schedule.stops.unshift(...(kept?.stops ?? []).filter(({ id }) => served.has(id)));

  console.log(`서울버스: 운행 ${schedule.frequencies.length}개, 시각을 알 수 없어 뺀 노선 ${skipped.join(" ") || "없음"}`);
  return schedule;
}

/** 받은 시각이 어느 요일에 다닌 버스의 것인지. 서울시는 어제 것이나 그제 것을 주므로, 두 밤의 요일이 다르면 null을 돌려준다. */
export function observedDay(collectedAt: Date): DayType | null {
  const [yesterday, before] = [1, 2].map((ago) => {
    const { day } = tonightAt(new Date(collectedAt.getTime() - hours(24 * ago) * 1000));
    return day === "late" ? "weekday" : day;
  });
  return yesterday === before ? yesterday : null;
}

/** 한 노선의 지난번 운행에서 하루치만 새것으로 바꾼다. 처음 보는 노선은 모든 요일에 새것을 쓰고, 새 시각을 읽지 못했으면 지난번 것을 둔다. */
export function replaceDay(kept: FrequencySchedule[], fresh: FrequencySchedule[], day: DayType): FrequencySchedule[] {
  if (fresh.length === 0) return kept;
  if (kept.length === 0) return fresh.map((run) => (run.isLate ? run : { ...run, days: dayTypes }));
  const hasLate = fresh.some(({ isLate }) => isLate);
  const others = kept
    .filter(({ isLate }) => !(isLate && hasLate))
    .map((run) => ({ ...run, days: run.days.filter((other) => other !== day) }));
  // 요일만 다른 운행은 하나로 적는다.
  const same = Map.groupBy([...fresh, ...others], ({ days: _, ...run }) => JSON.stringify(run));
  return [...same.values()].flatMap((runs) => {
    const days = dayTypes.filter((other) => runs.some((run) => run.days.includes(other)));
    return days.length > 0 ? [{ ...runs[0], days }] : [];
  });
}

function toStop(row: SeoulBusStop): Stop {
  return { id: row.station, name: row.stationNm, lat: Number(row.gpsY), lon: Number(row.gpsX) };
}

function toPatterns(route: SeoulBusRoute, kind: LineKind, rows: SeoulBusStop[], day: DayType): FrequencySchedule[] {
  const turn = rows.findIndex((row) => row.transYn === "Y");
  const halves = turn < 0 ? [rows] : [rows.slice(0, turn + 1), rows.slice(turn + 1)];
  const runs = halves.filter((half) => half.length > 1).map((half) => traceHalf(route, kind, half, day));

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

function traceHalf(route: SeoulBusRoute, kind: LineKind, rows: SeoulBusStop[], day: DayType): FrequencySchedule | null {
  const expected = estimateMinutes(rows.map(toStop));
  const first = traceRun(rows.map((row) => parseFirst(row.beginTm)), expected);
  const lastTimes = readLastTimes(route, rows);
  const last =
    kind === "심야" ? lastNightBus(route, first) : traceRun(rows.map((row) => lastTimes.get(Number(row.seq)) ?? null), expected);
  if (!last) return null;
  return {
    line: route.busRouteNm,
    kind,
    route: `S${route.busRouteId}`,
    days: [day],
    stops: rows.map((row) => row.station),
    orders: rows.map((row) => Number(row.seq)),
    minutes: last.minutes,
    first: Math.min(first?.start ?? last.start, last.start),
    last: last.start,
    every: usualEvery(route)
  };
}

/** 정류장에 공개된 막차 시각. 순번으로 찾는다. */
function readLastTimes(route: SeoulBusRoute, rows: SeoulBusStop[]): Map<number, number> {
  // 8146처럼 첫차도 막차도 그날 새벽인 버스가 있다. 노선 정보의 두 시각이 같은 날이면 막차를 다음 날로 넘기지 않는다.
  const parse = route.firstBusTm.slice(0, 8) === route.lastBusTm.slice(0, 8) ? parseFirst : parseLast;
  return new Map(rows.flatMap(({ seq, lastTm }) => {
    const time = parse(lastTm);
    return time === null ? [] : [[Number(seq), time]];
  }));
}

/**
 * 막차는 중간에서 끝나거나 중간부터 다니기도 한다. 공개된 막차보다 늦게 지나가게 되는 정류장을 막차에서 빼고,
 * 그런 정류장이 여럿이면 거기에도 서는 마지막 차를 따로 싣는다.
 */
export function splitLastRun(run: FrequencySchedule, lastTimes: ReadonlyMap<number, number>): FrequencySchedule[] {
  /** 정류장의 막차가 이 운행보다 몇 분 늦은지. 이르면 음수 */
  const slack = run.orders!.map((order, i) => (lastTimes.get(order) ?? Infinity) - (run.last + run.minutes[i]));
  const stopsWithin = (minutes: number) =>
    keepStops({ ...run, last: run.last + minutes }, (i) => slack[i] - minutes >= -MAX_LATER_THAN_STOP) ?? [];

  const missed = slack.filter((minutes) => minutes < -MAX_LATER_THAN_STOP).toSorted((a, b) => a - b);
  // 엉뚱한 시각이 하나쯤 섞여 있어도 끌려가지 않게 가운데 값을 쓴다.
  const sooner = missed[Math.floor((missed.length - 1) / 2)];
  const hasEarlierRun = missed.length >= MIN_EARLIER_STOPS && run.last + sooner >= run.first;
  return [stopsWithin(0), hasEarlierRun ? stopsWithin(sooner) : []].flat();
}

/**
 * 정류소별 막차 시각은 새벽 3시에 끊어서 집계된다. 그 뒤로도 다니는 심야버스는
 * 첫차의 통과 시각에서 소요시간을 얻고, 기점 막차 시각은 노선 정보에서 가져온다.
 */
function lastNightBus(route: SeoulBusRoute, first: BusRun | null): BusRun | null {
  const last = parseLast(route.lastBusTm.slice(8, 12));
  return first && last !== null ? { ...first, start: last } : null;
}
