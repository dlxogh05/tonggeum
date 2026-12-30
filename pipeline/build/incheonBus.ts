import { dayTypes, type DayType, type LineKind } from "../../src/network/format.ts";
import {
  readIncheonInfo,
  readIncheonRoutes,
  readIncheonStops,
  type TagoRouteInfo,
  type TagoStop
} from "../collect/incheonBus.ts";
import { estimateMinutes, TYPICAL_PACE } from "./busRun.ts";
import { parseFirst, parseLast } from "./clock.ts";
import { traceLastRun, type LastTimes } from "./incomingBus.ts";
import { keepServed } from "./passThrough.ts";
import type { Schedule, Stop } from "./schedule.ts";

const KINDS: Record<string, LineKind> = {
  간선버스: "간선",
  좌석버스: "간선",
  급행버스: "간선",
  지선버스: "지선",
  순환버스: "지선",
  광역버스: "광역",
  마을버스: "마을"
};

/** 서울시는 같은 노선과 정류소의 번호 앞자리를 다르게 쓴다. ICB365000145가 165000145다. */
const seoulIdOf = (id: string) => id.replace(/^ICB3/, "1");

export async function buildIncheonBus(dir: string, lastTimes: LastTimes = {}): Promise<Schedule> {
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };
  const routes = await readIncheonRoutes(dir);

  for (const { routeid } of routes) {
    const info = await readIncheonInfo(dir, routeid);
    const kind = KINDS[info?.routetp ?? ""];
    const { first, last } = readHours(info);
    const rows = await readIncheonStops(dir, routeid);
    if (!kind || first === null || last === null || last < first || rows.length < 2) continue;

    // 기점을 떠나는 시각만 공개돼 있어서, 나갔다가 돌아올 때까지를 한 번의 운행으로 본다.
    const outbound = rows.filter((row) => row.updowncd !== 1).toSorted(byOrder);
    const inbound = rows.filter((row) => row.updowncd === 1).toSorted(byOrder);
    const stops = [...outbound, ...inbound].map(toStop);
    const orders = [...outbound, ...inbound].map((row) => row.nodeord);
    const pace = TYPICAL_PACE[kind] ?? 1;
    const guess = estimateMinutes(stops).map((minute) => Math.round(minute * pace));
    const run = traceLastRun(lastTimes[seoulIdOf(routeid)], stops.map(({ id }) => seoulIdOf(id)), guess, last);
    const lastStart = run?.start ?? last;

    for (const [every, days] of Map.groupBy(dayTypes, (day) => interval(info, day))) {
      const pattern = keepServed(
        {
          line: String(info.routeno),
          kind,
          route: `I${routeid}`,
          days,
          stops: stops.map((stop) => stop.id),
          orders,
          minutes: run?.minutes ?? guess,
          first: first === last ? lastStart : Math.min(first, lastStart),
          last: lastStart,
          every,
          turn: inbound.length > 0 ? outbound.length - 1 : undefined,
          estimated: run ? "공개" : "거리"
        },
        stops
      );
      if (pattern) schedule.frequencies.push(pattern);
    }
    schedule.stops.push(...stops);
  }

  console.log(`인천버스: 노선 ${routes.length}개에서 운행 ${schedule.frequencies.length}개`);
  return schedule;
}

const byOrder = (a: TagoStop, b: TagoStop) => a.nodeord - b.nodeord;

const toStop = (row: TagoStop): Stop => ({ id: row.nodeid, name: row.nodenm, lat: row.gpslati, lon: row.gpslong });

/** 하루에 한 번만 다니면 첫차와 막차가 같다. 배차가 없는데 막차만 0000인 것은 자정이 아니라 빈칸이다. */
function readHours(info: TagoRouteInfo | undefined) {
  const [start, end] = [info?.startvehicletime, info?.endvehicletime].map(padClock);
  const first = parseFirst(start);
  const isFirstOnly = end === start || (end === "0000" && !info?.intervaltime);
  return { first, last: isFirstOnly ? first : parseLast(end) };
}

/** 430처럼 앞의 0이 떨어진 숫자로 올 때가 있다. */
function padClock(value: string | number | undefined): string {
  return String(value ?? "").padStart(4, "0");
}

function interval(info: TagoRouteInfo, day: DayType): number {
  const byDay = { weekday: info.intervaltime, saturday: info.intervalsattime, holiday: info.intervalsuntime };
  return byDay[day] || info.intervaltime || 0;
}
