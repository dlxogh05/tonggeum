import { dayTypes, type DayType, type LineKind } from "../../src/network/format.ts";
import { readGyeonggiTable } from "../collect/gyeonggiBus.ts";
import { estimateMinutes, TYPICAL_PACE } from "./busRun.ts";
import { parseFirst, parseLast } from "./clock.ts";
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

/** 요일마다 열 이름 앞에 붙는 말 */
const DAY_PREFIX: Record<DayType, string> = { weekday: "", saturday: "sat", holiday: "sun" };

/**
 * 마을버스는 토요일 칸이 모두 비어 있고, 일요일 칸이 주말 시각이다. 같은 노선을 하나씩 물으면(15080662)
 * 토요일도 일요일과 똑같이 나온다(2026-12-29에 물어본 31개 노선 모두).
 */
const prefixOf = (route: Row, day: DayType) =>
  day === "saturday" && !route.satUpFirstTime && route.sunUpFirstTime ? DAY_PREFIX.holiday : DAY_PREFIX[day];

const DIRECTIONS = { 상행: "up", 하행: "down" } as const;

/** 서지 않고 지나가는 지점에는 이름 끝에 표시가 붙어 있다. */
const PASSES_THROUGH = /\((경유|미정차)\)$/;

type Row = Record<string, string>;

export async function buildGyeonggiBus(dir: string): Promise<Schedule> {
  const routes = await readGyeonggiTable(dir, "route");
  const visits = Map.groupBy(await readGyeonggiTable(dir, "routestation"), (row) => `${row.routeId} ${row.upDown}`);
  const rowsOf = (route: Row, label: string) =>
    (visits.get(`${route.routeId} ${label}`) ?? []).toSorted((a, b) => Number(a.staOrder) - Number(b.staOrder));
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };

  for (const route of routes) {
    const kind = KINDS[route.routeTypeCd];
    if (!kind || route.routeName.includes("예약")) continue;
    const pace = measurePace(route, rowsOf(route, "상행").map(toStop)) ?? TYPICAL_PACE[kind] ?? 1;
    for (const [label, direction] of Object.entries(DIRECTIONS)) {
      const rows = rowsOf(route, label);
      const patterns = toPatterns(route, kind, direction, rows, pace);
      if (patterns.length === 0) continue;
      schedule.frequencies.push(...patterns);
      schedule.stops.push(...rows.map(toStop));
    }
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
  if (upStops.length < 2) return null;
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
  pace: number
): FrequencySchedule[] {
  const stops = rows.map(toStop);
  const minutes = estimateMinutes(stops);
  const served = stops.map((_, i) => i).filter((i) => !PASSES_THROUGH.test(stops[i].name));
  if (served.length < 2) return [];

  const daysByHours = Map.groupBy(dayTypes, (day) => JSON.stringify(readHours(route, day, direction)));
  return [...daysByHours].flatMap(([hours, days]) => {
    const parsed = JSON.parse(hours) as Hours | null;
    if (!parsed) return [];
    return {
      line: route.routeName,
      kind,
      route: `G${route.routeId}`,
      days,
      stops: served.map((i) => stops[i].id),
      orders: served.map((i) => Number(rows[i].staOrder)),
      minutes: served.map((i) => Math.round(minutes[i] * pace)),
      ...parsed,
      estimated: true as const
    };
  });
}

interface Hours {
  first: number;
  last: number;
  every: number;
}

function readHours(route: Row, day: DayType, direction: "up" | "down"): Hours | null {
  const prefix = prefixOf(route, day);
  const column = (name: string) => route[prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name];
  const first = parseFirst(column(`${direction}FirstTime`));
  const last = parseLast(column(`${direction}LastTime`));
  const every = Number(column("npeekAlloc")) || Number(column("peekAlloc")) || 0;
  // 배차가 없는 노선의 막차 00:00은 자정이 아니라 빈칸이다.
  if (first === null || last === null || every === 0 || last < first) return null;
  return { first, last, every };
}
