import type { Line } from "../network/format.ts";
import type { Network } from "../network/network.ts";

/** 어느 묶음을 몇 번째 정류장에서 타고 몇 번째에서 내리는지 */
export interface Service {
  pattern: number;
  boardAt: number;
  alightAt: number;
}

/** 정류장 번호 목록. 바퀴마다 비우고 다시 쓴다. */
export class StopList {
  readonly stops: Int32Array;
  count = 0;

  constructor(size: number) {
    this.stops = new Int32Array(size);
  }

  add(stop: number): void {
    this.stops[this.count++] = stop;
  }

  clear(): void {
    this.count = 0;
  }
}

/** 훑을 묶음과, 묶음마다 훑기 시작하는 순번 */
export class Sweep {
  /** 앞에서부터 count개만 쓴다. */
  readonly patterns: Int32Array;
  count = 0;
  private readonly positions: Int16Array;
  private readonly visits: Network["visits"];

  constructor({ patterns, visits }: Network) {
    this.patterns = new Int32Array(patterns.count);
    this.positions = new Int16Array(patterns.count).fill(-1);
    this.visits = visits;
  }

  /** 정류장들을 지나는 묶음을 모두 담는다. 한 묶음이 여러 곳을 지나면 pick이 고른 순번에서 시작한다. */
  gather({ stops, count: stopCount }: StopList, pick: (a: number, b: number) => number): void {
    const { patterns, positions } = this;
    const { start, pattern, position } = this.visits;
    let count = 0;
    for (let i = 0; i < stopCount; i++) {
      const end = start[stops[i] + 1];
      for (let v = start[stops[i]]; v < end; v++) {
        const p = pattern[v];
        if (positions[p] < 0) {
          patterns[count++] = p;
          positions[p] = position[v];
        } else {
          positions[p] = pick(positions[p], position[v]);
        }
      }
    }
    this.count = count;
  }

  /** 이 묶음을 훑기 시작할 순번. 꺼내면 다음 바퀴를 위해 지운다. */
  take(pattern: number): number {
    const position = this.positions[pattern];
    this.positions[pattern] = -1;
    return position;
  }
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
