import { distance, toPlane, type Point } from "../../src/network/geo.ts";
import type { Schedule } from "./schedule.ts";

/** 지도에 그을 지하철 노선. 이어진 역 사이를 between이 알려 주는 철길로 따라간 선들이다. */
export function traceRailways({ stops, trains, frequencies }: Schedule, between: (from: string, to: string) => readonly Point[]): Point[][] {
  const placeOf = new Map(stops.map((stop) => [stop.id, toPlane(stop)]));
  const runs = [...trains, ...frequencies].map((run) => {
    const places = run.stops.map((id) => placeOf.get(id)!);
    const length = places.slice(1).reduce((sum, place, i) => sum + distance(places[i], place), 0);
    return { ids: run.stops, spacing: length / (places.length - 1) };
  });

  // 역마다 서는 열차부터 긋는다. 급행은 새로 지나는 역이 없어서 저절로 빠진다.
  const drawn = new Set<string>();
  const visited = new Set<string>();
  const railways: Point[][] = [];
  for (const { ids } of runs.sort((a, b) => a.spacing - b.spacing)) {
    if (ids.every((id) => visited.has(id))) continue;
    let line: Point[] = [];
    for (let i = 1; i < ids.length; i++) {
      const link = [ids[i - 1], ids[i]].sort().join(">");
      if (drawn.has(link)) {
        if (line.length > 0) railways.push(line);
        line = [];
        continue;
      }
      drawn.add(link);
      line.push(...between(ids[i - 1], ids[i]));
    }
    if (line.length > 0) railways.push(line);
    for (const id of ids) visited.add(id);
  }
  return railways;
}
