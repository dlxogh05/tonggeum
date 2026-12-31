import { dayTypes, type DayType, type LineKind } from "../../src/network/format.ts";
import { readGyeonggiTable } from "../collect/gyeonggiBus.ts";
import { estimateMinutes, TYPICAL_PACE } from "./busRun.ts";
import { parseFirst, parseLast } from "./clock.ts";
import { traceLastRun, type LastTimes } from "./incomingBus.ts";
import { keepServed } from "./passThrough.ts";
import type { FrequencySchedule, Schedule, Stop } from "./schedule.ts";

/** 시외버스(41~43)·공항버스(51~53)·호출형 똑버스(50)는 뺀다. */
const KINDS: Record<string, LineKind> = {
  "11": "광역",
  "12": "일반",
  "13": "일반",
  "14": "광역",
  "15": "일반",
  "16": "광역",
  "21": "광역",
  "22": "일반",
  "23": "일반",
  "30": "마을"
};

/** 미리 예약해야 타는 버스와 새벽 3시에 한 번 나오는 출근 버스(100출). 뒤엣것은 밤에 막차로 잘못 잡힌다. */
const LEFT_OUT = /예약|출$/;

/**
 * 적힌 막차가 다니지 않는 노선과 방향. 2026-12-30과 31일 밤에 버스 위치를 물어, 같은 시의 다른 버스는 보이는데
 * 이틀 다 안 보인 것만 적는다. 파주 93-3의 돌아오는 막차는 23:00으로 적혀 있지만 22시 반쯤 이미 지나갔다.
 */
const LAST_NOT_SEEN = new Set(["229000127 down"]);

/** 요일마다 열 이름 앞에 붙는 말 */
const DAY_PREFIX: Record<DayType, string> = { weekday: "", saturday: "sat", holiday: "sun" };

/**
 * 마을버스는 토요일 칸이 모두 비어 있고, 일요일 칸이 주말 시각이다. 같은 노선을 하나씩 물으면(15080662)
 * 토요일도 일요일과 똑같이 나온다(2026-12-29에 물어본 31개 노선 모두).
 */
const prefixOf = (route: Row, day: DayType) =>
  day === "saturday" && !route.satUpFirstTime && route.sunUpFirstTime ? DAY_PREFIX.holiday : DAY_PREFIX[day];

type Row = Record<string, string>;

export async function buildGyeonggiBus(dir: string, lastTimes: LastTimes = {}): Promise<Schedule> {
  const routes = await readGyeonggiTable(dir, "route");
  const visits = Map.groupBy(await readGyeonggiTable(dir, "routestation"), (row) => `${row.routeId} ${row.upDown}`);
  const rowsOf = (route: Row, label: string) =>
    (visits.get(`${route.routeId} ${label}`) ?? []).toSorted((a, b) => Number(a.staOrder) - Number(b.staOrder));
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };

  for (const route of routes) {
    const kind = KINDS[route.routeTypeCd];
    if (!kind || LEFT_OUT.test(route.routeName)) continue;
    const [out, back] = [rowsOf(route, "상행"), rowsOf(route, "하행")];
    const pace = measurePace(route, out.map(toStop)) ?? TYPICAL_PACE[kind] ?? 1;
    const published = lastTimes[route.routeId];
    // 하행 시각이 비어 있으면 회차 지점까지 간 차가 그대로 돌아온다고 보고, 나갔다가 돌아올 때까지를 한 번의 운행으로 잇는다.
    const isRoundTrip = out.length > 0 && back.length > 0 && dayTypes.every((day) => !readHours(route, day, "down"));
    const patterns = isRoundTrip
      ? toPatterns(route, kind, "up", [...out, ...back], pace, published, out.length - 1)
      : [
          ...toPatterns(route, kind, "up", out, pace, published),
          ...toPatterns(route, kind, "down", back, pace, published)
        ];
    if (patterns.length === 0) continue;
    schedule.frequencies.push(...patterns);
    schedule.stops.push(...[...out, ...back].map(toStop));
  }

  console.log(`경기버스: 노선 ${routes.length}개에서 운행 ${schedule.frequencies.length}개`);
  return schedule;
}

const toStop = (row: Row): Stop => ({
  id: row.stationId,
  name: row.stationName,
  lat: Number(row.y),
  lon: Number(row.x)
});

/**
 * 추정한 소요시간에 곱할 배율. 상행 막차가 회차지에서 그대로 하행 막차가 되는 노선이 많아서,
 * 두 막차 시각의 차이가 곧 편도 소요시간이다. 첫차끼리의 차이와 견줘 덜 쉬고 나온 쪽을 믿는다.
 *
 * 전체 시간을 이렇게 맞추면 중간 정류장 시각의 92%가 추정의 0.85~1.25배 안에 든다(서울버스로 잰 값).
 */
function measurePace(route: Row, upStops: Stop[]): number | null {
  if (upStops.length < 2 || isBlank(route.downFirstTime, route.downLastTime)) return null;
  const guess = estimateMinutes(upStops).at(-1)!;
  const gaps = [
    (parseFirst(route.downFirstTime) ?? 0) - (parseFirst(route.upFirstTime) ?? 0),
    (parseLast(route.downLastTime) ?? 0) - (parseLast(route.upLastTime) ?? 0)
  ];
  const plausible = gaps.filter((gap) => gap > guess * 0.5 && gap < guess * 1.8);
  return plausible.length > 0 ? Math.min(...plausible) / guess : null;
}

function toPatterns(
  route: Row,
  kind: LineKind,
  direction: "up" | "down",
  rows: Row[],
  pace: number,
  published: LastTimes[string] | undefined,
  turn?: number
): FrequencySchedule[] {
  const stops = rows.map(toStop);
  const ids = stops.map((stop) => stop.id);
  const guess = estimateMinutes(stops).map((minute) => Math.round(minute * pace));
  // 공개된 시각은 평일 것이다. 다른 날의 막차도 평일만큼 적힌 것과 어긋난다고 본다.
  const listed = readHours(route, "weekday", direction)?.last;
  const run = listed === undefined ? null : traceLastRun(published, ids, guess, listed);

  const daysByHours = Map.groupBy(dayTypes, (day) => JSON.stringify(readHours(route, day, direction)));
  return [...daysByHours].flatMap(([hours, days]) => {
    const parsed = JSON.parse(hours) as Hours | null;
    if (!parsed) return [];
    const last = run ? parsed.last + run.start - listed! : parsed.last;
    const pattern: FrequencySchedule = {
      line: route.routeName,
      kind,
      route: `G${route.routeId}`,
      days,
      stops: ids,
      orders: rows.map((row) => Number(row.staOrder)),
      minutes: run?.minutes ?? guess,
      // 한 번만 다니는 버스는 첫차가 곧 막차다.
      first: parsed.first === parsed.last ? last : Math.min(parsed.first, last),
      last,
      every: parsed.every,
      turn,
      estimated: run ? "공개" : "거리"
    };
    return keepServed(pattern, stops) ?? [];
  });
}

interface Hours {
  first: number;
  last: number;
  every: number;
}

/** 첫차가 00:00이고 막차도 00:00이거나 비었으면 자정이 아니라 빈칸이다. */
const isBlank = (firstTime: string, lastTime: string) => firstTime === "00:00" && ["", "00:00"].includes(lastTime);

/**
 * 배차가 비어 있는 노선은 하루에 몇 번만 다닌다. 강남과 잠실에서 새벽에 떠나는 심야버스도 그렇다.
 * 시각을 아는 첫차와 막차만 싣는다(every 0). 그런 노선의 막차가 비었거나 00:00이면 모르는 것이라 첫차 한 대만 싣는다.
 */
function readHours(route: Row, day: DayType, direction: "up" | "down"): Hours | null {
  const prefix = prefixOf(route, day);
  const column = (name: string) => route[prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name];
  const [firstTime, lastTime] = [column(`${direction}FirstTime`), column(`${direction}LastTime`)];
  if (isBlank(firstTime, lastTime)) return null;
  const every = Number(column("npeekAlloc")) || Number(column("peekAlloc")) || 0;
  const isUnknown = LAST_NOT_SEEN.has(`${route.routeId} ${direction}`) || ["", "00:00"].includes(lastTime);
  const isFirstOnly = every === 0 && (isUnknown || lastTime === firstTime);
  const first = parseFirst(firstTime);
  const last = isFirstOnly ? first : parseLast(lastTime);
  if (first === null || last === null || last < first) return null;
  return { first, last, every };
}
