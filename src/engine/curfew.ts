import { distance, type Point } from "../network/geo.ts";
import { pointOf, stopsNear, walkSeconds, type Network } from "../network/network.ts";
import { lastTrip, latestTrip, NO_TRIP, readyTime } from "./trips.ts";
import { StopList, Sweep } from "./visits.ts";

/** 집에 갈 방법이 없는 곳의 시각. 다른 어떤 시각보다 이르다. */
export const NEVER = -1;

/** 집에서 걸어갈 만한 직선거리. 27분쯤 걸린다. */
export const HOME_WALK_METERS = 1500;
/** 있던 곳에서 차를 타러 걸어갈 만한 직선거리. 18분쯤 걸린다. */
export const PLACE_WALK_METERS = 1000;

/** 네 번까지 갈아탄다. 더 늘려도 결과가 거의 달라지지 않는다. */
export const MAX_RIDES = 5;

/** 한 번 더 갈아타려면 이만큼은 시간을 벌어야 한다. */
export const TRANSFER_WORTH = 5 * 60;

/** 집 하나를 기준으로 계산한, 모든 정류장의 마지막 출발 시각 */
export interface Curfews {
  home: Point;
  /** 집에 닿아야 하는 시각(초) */
  deadline: number;
  /** i번째는 차를 i번 타는 방법이다. */
  byRides: Round[];
  /** 몇 번을 타든 이보다 늦으면 집에 가지 못한다. */
  latest: Int32Array;
}

/** 정류장마다의 시각. 덜 타고도 그만큼 늦게 떠날 수 있는 정류장은 NEVER로 둔다. */
interface Round {
  /** 이 정류장에서 바로 탈 때 */
  boardBy: Int32Array;
  /** 가까운 정류장으로 걸어가서 타도 될 때 */
  leaveBy: Int32Array;
}

/**
 * 집에서 거꾸로 훑어, 모든 정류장의 "마지막으로 떠나도 되는 시각"을 한 번에 구한다.
 *
 * RAPTOR(Delling 외, 2012)를 시간 반대 방향으로 돌린 것이다. r번째 바퀴는 차를 r번 타는 길을 찾는다.
 * 직전 바퀴에서 시각이 늦춰진 정류장을 지나는 묶음만 다시 보고, 묶음은 뒤에서 앞으로 한 번만 훑는다.
 */
export function findCurfews(network: Network, home: Point, deadline: number): Curfews {
  const { patterns, walks, count } = network;
  const nowhere = new Int32Array(count).fill(NEVER);
  const onFoot = nowhere.slice();
  const improved = new StopList(count);
  for (const stop of stopsNear(network, home, HOME_WALK_METERS)) {
    onFoot[stop] = deadline - walkSeconds(network, stop, home);
    improved.add(stop);
  }

  const byRides: Round[] = [{ boardBy: nowhere, leaveBy: onFoot }];
  const bestBoard = nowhere.slice();
  const bestLeave = onFoot.slice();
  const boarded = new StopList(count);
  const sweep = new Sweep(network);
  while (byRides.length <= MAX_RIDES) {
    const alightBy = byRides.at(-1)!.leaveBy;
    const boardBy = nowhere.slice();
    boarded.clear();
    sweep.gather(improved, Math.max);
    for (let i = 0; i < sweep.count; i++) {
      const pattern = sweep.patterns[i];
      const start = patterns.start[pattern];
      const last = lastTrip(patterns, pattern);
      let trip = NO_TRIP;
      for (let position = sweep.take(pattern); position >= 0; position--) {
        const stop = patterns.stops[start + position];
        if (trip !== NO_TRIP) {
          const time = readyTime(patterns, pattern, trip, position);
          if (time > bestBoard[stop]) {
            if (boardBy[stop] === NEVER) boarded.add(stop);
            boardBy[stop] = time;
            bestBoard[stop] = time;
          }
        }
        // 막차를 탔으면 더 늦은 차는 없다.
        if (trip !== last && alightBy[stop] !== NEVER) {
          trip = Math.max(trip, latestTrip(patterns, pattern, position, alightBy[stop]));
        }
      }
    }

    const leaveBy = nowhere.slice();
    improved.clear();
    for (let i = 0; i < boarded.count; i++) {
      const stop = boarded.stops[i];
      const time = boardBy[stop];
      if (time > bestLeave[stop]) {
        if (leaveBy[stop] === NEVER) improved.add(stop);
        leaveBy[stop] = bestLeave[stop] = time;
      }
      const end = walks.start[stop + 1];
      for (let w = walks.start[stop]; w < end; w++) {
        const neighbor = walks.to[w];
        const earlier = time - walks.seconds[w];
        if (earlier <= bestLeave[neighbor]) continue;
        if (leaveBy[neighbor] === NEVER) improved.add(neighbor);
        leaveBy[neighbor] = bestLeave[neighbor] = earlier;
      }
    }
    byRides.push({ boardBy, leaveBy });
  }
  return { home, deadline, byRides, latest: bestLeave };
}

/** 차를 타지 않고 집까지 걸어갈 만한지. place는 정류장 번호여도 된다. */
export const isStroll = (network: Network, place: number | Point, home: Point) =>
  distance(pointOf(network, place), home) <= HOME_WALK_METERS && walkSeconds(network, place, home) <= network.maxWalk;

/** 정류장이 아닌 곳에서 차를 0번, 1번, 2번, … 탈 때의 마지막 출발 시각 */
export function curfewsAt(network: Network, { home, deadline, byRides }: Curfews, place: Point): number[] {
  const nearby = stopsNear(network, place, PLACE_WALK_METERS);
  return byRides.map(({ boardBy }, rides) => {
    if (rides === 0) {
      return isStroll(network, place, home) ? deadline - walkSeconds(network, place, home) : NEVER;
    }
    let latest = NEVER;
    for (const stop of nearby) {
      if (boardBy[stop] !== NEVER) latest = Math.max(latest, boardBy[stop] - walkSeconds(network, place, stop));
    }
    return latest;
  });
}

/** 몇 분 더 늦추자고 한 번 더 갈아타는 길은 세지 않는다. */
export const isWorthwhile = (later: number, earlier: number) =>
  later !== NEVER && (earlier === NEVER || later >= earlier + TRANSFER_WORTH);

/** 정류장마다 시각 하나로 줄인다. */
export function mergeCurfews({ byRides }: Pick<Curfews, "byRides">): Int32Array {
  const [onFoot, ...rides] = byRides;
  const merged = onFoot.leaveBy.slice();
  for (const { leaveBy } of rides) {
    for (let stop = 0; stop < merged.length; stop++) {
      if (isWorthwhile(leaveBy[stop], merged[stop])) merged[stop] = leaveBy[stop];
    }
  }
  return merged;
}
