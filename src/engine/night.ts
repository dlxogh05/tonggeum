import type { Point } from "../network/geo.ts";
import type { Network } from "../network/network.ts";
import { curfewsAt, findCurfews, isWorthwhile, mergeCurfews, NEVER, type Curfews } from "./curfew.ts";
import { departure, firstTrip, lastTrip } from "./trips.ts";

/*
 * 막차는 오늘 밤 다니는 보통 차로 집에 닿는 가장 늦은 출발이다. 밤새 다니는 심야버스는 막차로 치지 않고 따로 센다.
 * 보통 막차를 놓치면 첫차까지 몇 시간이 비지만, 심야버스는 첫차 바로 앞까지 다녀서 놓쳐도 곧 첫차가 온다. 근거는 docs/data.md에 있다.
 */

/**
 * 첫차가 이 뒤에 나오고 막차가 새벽 이때까지 있으면 밤새 다니는 노선이다.
 * 그런 노선에 적힌 막차는 모두 2시 뒤지만, 공개된 정류장 시각에 맞추면 30분까지 일러진다(pipeline/build/incomingBus.ts).
 */
const OVERNIGHT_OPENS = 21 * 3600;
const OVERNIGHT_CLOSES = 25.5 * 3600;

/** 노선망과, 거기서 셈한 마지막 출발 */
export interface Homeward {
  network: Network;
  curfews: Curfews;
}

/** 집 하나의 밤 */
export interface Night {
  /** 보통 차만 탈 때 */
  ordinary: Homeward;
  /** 심야버스까지 탈 때 */
  overnight: Homeward;
}

export function findNight(whole: Network, ordinary: Network, home: Point, deadline: number): Night {
  const solve = (network: Network) => ({ network, curfews: findCurfews(network, home, deadline) });
  return { ordinary: solve(ordinary), overnight: solve(whole) };
}

/** place에서 막차를 찾을 노선망. 보통 차로는 갈 수 없는 곳이면 심야버스도 막차로 친다. */
export const lastFrom = ({ ordinary, overnight }: Night, place: Point): Homeward =>
  latestAt(ordinary, place) === NEVER ? overnight : ordinary;

/** 한 곳을 나서야 하는 시각. 갈 수 없으면 둘 다 NEVER */
export interface LeaveBy {
  /** 막차로 갈 때 */
  last: number;
  /** 심야버스까지 탈 때. 막차가 끊긴 뒤에 심야버스가 없으면 last와 같다. */
  overnight: number;
}
/** 정류장마다의 시각 */
export type StopCurfews = Record<keyof LeaveBy, Int32Array>;

export const leaveByAt = ({ ordinary, overnight }: Night, place: Point): LeaveBy =>
  pair(latestAt(ordinary, place), latestAt(overnight, place));

export function leaveByStops({ ordinary, overnight }: Night): StopCurfews {
  const last = mergeCurfews(ordinary.curfews);
  const latest = mergeCurfews(overnight.curfews);
  for (let stop = 0; stop < last.length; stop++) {
    const leaveBy = pair(last[stop], latest[stop]);
    last[stop] = leaveBy.last;
    latest[stop] = leaveBy.overnight;
  }
  return { last, overnight: latest };
}

function pair(last: number, overnight: number): LeaveBy {
  if (last === NEVER) return { last: overnight, overnight };
  return { last, overnight: isWorthwhile(overnight, last) ? overnight : last };
}

const latestAt = ({ network, curfews }: Homeward, place: Point) =>
  curfewsAt(network, curfews, place).reduce((latest, time) => (isWorthwhile(time, latest) ? time : latest), NEVER);

/** 밤새 다니는 노선을 뺀 노선망 */
export function withoutOvernight(network: Network): Network {
  const { patterns, visits, count } = network;
  const opens = new Int32Array(network.lines.length).fill(0x7fffffff);
  const closes = new Int32Array(network.lines.length);
  for (let p = 0; p < patterns.count; p++) {
    const line = patterns.line[p];
    opens[line] = Math.min(opens[line], departure(patterns, p, firstTrip(patterns, p), 0));
    closes[line] = Math.max(closes[line], departure(patterns, p, lastTrip(patterns, p), 0));
  }
  const isOvernight = (line: number) => opens[line] >= OVERNIGHT_OPENS && closes[line] >= OVERNIGHT_CLOSES;

  const start = new Int32Array(count + 1);
  const pattern = new Int32Array(visits.pattern.length);
  const position = new Int16Array(visits.position.length);
  let kept = 0;
  for (let stop = 0; stop < count; stop++) {
    for (let v = visits.start[stop]; v < visits.start[stop + 1]; v++) {
      if (isOvernight(patterns.line[visits.pattern[v]])) continue;
      pattern[kept] = visits.pattern[v];
      position[kept++] = visits.position[v];
    }
    start[stop + 1] = kept;
  }
  return { ...network, visits: { start, pattern: pattern.slice(0, kept), position: position.slice(0, kept) } };
}
