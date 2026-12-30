import {
  COORDINATE_SCALE,
  packOrder,
  toDeltas,
  type DayType,
  type Line,
  type StopsFile,
  type TimetableFile
} from "../../src/network/format.ts";
import { districtOf, type District } from "./districts.ts";
import type { Schedule, Stop } from "./schedule.ts";
import type { Transfer } from "./transfers.ts";

/**
 * 정류장을 노선이 지나는 순서로 다시 번호 매긴다. 이웃한 정류장끼리 번호와 좌표가 비슷해져서 압축이 잘 된다.
 * 지하철역이 앞에, 버스 정류장이 뒤에 온다.
 */
export function numberStops(
  schedule: Schedule,
  districts: District[],
  depths: ReadonlyMap<string, number>,
  transfers: readonly Transfer[]
): { file: Omit<StopsFile, "collectedOn">; indexOf: Map<string, number> } {
  // 세 지역이 같은 정류소 번호를 쓴다. 먼저 읽은 쪽의 이름과 좌표를 남긴다.
  const known = new Map<string, Stop>();
  for (const stop of schedule.stops) if (!known.has(stop.id)) known.set(stop.id, stop);

  const isSubway = ({ kind }: { kind: string }) => kind === "지하철";
  const patterns = [...schedule.trains, ...schedule.frequencies];
  const stationIds = new Set(patterns.filter(isSubway).flatMap((pattern) => pattern.stops));
  const busStopIds = new Set(patterns.filter((pattern) => !isSubway(pattern)).flatMap((pattern) => pattern.stops));
  const ids = [...stationIds, ...busStopIds];
  const stops = ids.map((id) => known.get(id)!);
  const indexOf = new Map(ids.map((id, i) => [id, i]));

  return {
    indexOf,
    file: {
      stationLines: stops.slice(0, stationIds.size).map((stop) => stop.line ?? ""),
      depths: ids.slice(0, stationIds.size).map((id) => depths.get(id) ?? null),
      transfers: transfers.map(({ from, to, seconds }) => [indexOf.get(from)!, indexOf.get(to)!, seconds]),
      names: stops.map((stop) => stop.name),
      district: stops.map((stop) => districtOf(districts, stop)),
      districts: districts.map((district) => district.name),
      lat: toDeltas(stops.map((stop) => Math.round(stop.lat * COORDINATE_SCALE))),
      lon: toDeltas(stops.map((stop) => Math.round(stop.lon * COORDINATE_SCALE)))
    }
  };
}

export function encodeDay(schedule: Schedule, day: DayType, indexOf: Map<string, number>): TimetableFile {
  const lines: Line[] = [];
  const lineIndex = new Map<string, number>();
  const toLine = ({ line, kind, route }: { line: string; kind: Line["kind"]; route?: string }) => {
    const key = `${kind} ${line} ${route}`;
    if (!lineIndex.has(key)) {
      lineIndex.set(key, lines.length);
      lines.push({ name: line, kind, route });
    }
    return lineIndex.get(key)!;
  };
  const toStops = (ids: string[]) => toDeltas(ids.map((id) => indexOf.get(id)!));
  const runsToday = ({ days }: { days: readonly DayType[] }) => days.includes(day);

  return {
    timetables: schedule.trains.filter(runsToday).map((pattern) => ({
      line: toLine(pattern),
      stops: toStops(pattern.stops),
      trips: pattern.trips.map(toDeltas),
      numbers: toDeltas(pattern.numbers)
    })),
    frequencies: schedule.frequencies.filter(runsToday).map((pattern) => ({
      line: toLine(pattern),
      stops: toStops(pattern.stops),
      minutes: toDeltas(pattern.minutes),
      first: pattern.first,
      last: pattern.last,
      every: pattern.every,
      ...(pattern.turn && { turn: pattern.turn }),
      ...(pattern.orders && { order: packOrder(pattern.orders) }),
      ...(pattern.estimated && { estimated: pattern.estimated }),
      ...(pattern.isLate && { isLate: pattern.isLate })
    })),
    lines
  };
}
