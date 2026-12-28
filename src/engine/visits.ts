import type { Line } from "../network/format.ts";
import type { Network } from "../network/network.ts";

/** 어느 묶음을 몇 번째 정류장에서 타고 몇 번째에서 내리는지 */
export interface Service {
  pattern: number;
  boardAt: number;
  alightAt: number;
}

/** 정류장들을 지나는 묶음마다 순번 하나. 여러 곳을 지나면 pick이 고른다. */
export function patternsThrough(
  { visits, patterns }: Network,
  stops: Iterable<number>,
  pick: (a: number, b: number) => number
): [pattern: number, position: number][] {
  const positions = new Int16Array(patterns.count).fill(-1);
  const found: number[] = [];
  for (const stop of stops) {
    for (let v = visits.start[stop]; v < visits.start[stop + 1]; v++) {
      const pattern = visits.pattern[v];
      const position = visits.position[v];
      if (positions[pattern] < 0) {
        found.push(pattern);
        positions[pattern] = position;
      } else {
        positions[pattern] = pick(positions[pattern], position);
      }
    }
  }
  return found.map((pattern) => [pattern, positions[pattern]]);
}

/** 같은 노선이라도 행선지가 다른 차는 묶음이 다르다. from에서 타서 to에서 내릴 수 있는 묶음을 모두 찾는다. */
export function servicesOf({ patterns, visits, lines }: Network, line: Line, from: number, to: number): Service[] {
  const services: Service[] = [];
  for (let v = visits.start[from]; v < visits.start[from + 1]; v++) {
    const pattern = visits.pattern[v];
    const { name, kind } = lines[patterns.line[pattern]];
    if (name !== line.name || kind !== line.kind) continue;
    const boardAt = visits.position[v];
    const ahead = patterns.stops.subarray(patterns.start[pattern] + boardAt + 1, patterns.start[pattern + 1]).indexOf(to);
    if (ahead >= 0) services.push({ pattern, boardAt, alightAt: boardAt + 1 + ahead });
  }
  return services;
}
