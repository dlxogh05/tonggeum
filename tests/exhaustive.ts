import { HOME_WALK_METERS, NEVER, PLACE_WALK_METERS } from "../src/engine/curfew.ts";
import type { Point } from "../src/network/geo.ts";
import { walkSeconds, type Network } from "../src/network/network.ts";

const MAX_RIDES = 5;
const BOARDING_MARGIN = 120;

/**
 * 정류장에서 집까지 가는 모든 길을 끝까지 따라가 보고 가장 늦은 출발 시각을 구한다.
 * 느리지만 규칙을 그대로 옮긴 것이라, 엔진이 맞는지 견줄 답으로 쓴다.
 */
export function latestByBruteForce(network: Network, home: Point, deadline: number): number[] {
  const memo = new Map<string, number>();

  /** 차를 rides번까지 타고 집에 가려면 stop에 언제까지 있어야 하나 */
  const leaveBy = (stop: number, rides: number, canWalk: boolean): number => {
    const key = `${stop} ${rides} ${canWalk}`;
    const known = memo.get(key);
    if (known !== undefined) return known;

    let latest = NEVER;
    const toHome = walkSeconds(network, stop, home);
    const isNearHome = network.grid.within(home, HOME_WALK_METERS).includes(stop);
    if (isNearHome && toHome <= network.maxWalk) latest = deadline - toHome;
    if (rides > 0) {
      for (const time of boardingTimes(stop, rides)) latest = Math.max(latest, time);
      if (canWalk) {
        for (let w = network.walks.start[stop]; w < network.walks.start[stop + 1]; w++) {
          for (const time of boardingTimes(network.walks.to[w], rides)) {
            latest = Math.max(latest, time - network.walks.seconds[w]);
          }
        }
      }
    }
    memo.set(key, latest);
    return latest;
  };

  /** stop에서 바로 탈 수 있는 모든 차에 대해, 늦어도 나와 있어야 하는 시각 */
  const boardingTimes = (stop: number, rides: number): number[] => {
    const { patterns } = network;
    const times: number[] = [];
    for (let p = 0; p < patterns.count; p++) {
      const route = [...patterns.stops.subarray(patterns.start[p], patterns.start[p + 1])];
      route.forEach((boardStop, board) => {
        if (boardStop !== stop) return;
        for (let alight = board + 1; alight < route.length; alight++) {
          const alightBy = leaveBy(route[alight], rides - 1, true);
          if (alightBy === NEVER) continue;
          for (const { ready, arrive } of vehicles(network, p, board, alight, alightBy)) {
            if (arrive <= alightBy) times.push(ready);
          }
        }
      });
    }
    return times;
  };

  return Array.from({ length: network.count }, (_, stop) => leaveBy(stop, MAX_RIDES, true));
}

/**
 * place에서 집까지 가는 모든 길 가운데 가장 덜 힘든 길의 힘든 정도. 갈아탈 차마다 가장 늦은 것을 타고, 3분씩 먼저 나가 있는다.
 * 차 한 번은 5분 걷는 만큼 힘들고, 막차 길보다 일찍 나서는 시간과 길에서 보내는 시간은 걷기의 1/3로 친다.
 */
export function lightestByBruteForce(
  network: Network,
  home: Point,
  deadline: number,
  place: Point,
  latest: number
): number {
  const { patterns, walks, grid } = network;
  const nearPlace = new Set(grid.within(place, PLACE_WALK_METERS));
  const routes = Array.from({ length: patterns.count }, (_, p) => [
    ...patterns.stops.subarray(patterns.start[p], patterns.start[p + 1])
  ]);
  let lightest = Infinity;

  /** stop에 by까지 가 있으면 되고, 그 뒤로 effort만큼 힘들여 arrive에 집에 닿는다. */
  const follow = (stop: number, by: number, effort: number, arrive: number | null, rides: number): void => {
    if (rides === 0 || by < latest - 3600) return;
    routes.forEach((route, p) => {
      const alight = route.indexOf(stop);
      for (let board = 0; board < alight; board++) {
        const [caught] = vehicles(network, p, board, alight, by)
          .filter((vehicle) => vehicle.arrive <= by)
          .sort((a, b) => b.ready - a.ready);
        if (!caught) continue;
        const boardStop = route[board];
        const ready = caught.ready - 180;
        const total = effort + 300;
        const atHome = arrive ?? caught.arrive + effort;
        if (nearPlace.has(boardStop)) {
          const seconds = walkSeconds(network, place, boardStop);
          const leave = ready - seconds;
          if (leave >= latest - 3600) {
            lightest = Math.min(lightest, total + seconds + (latest - leave + (atHome - leave)) / 3);
          }
        }
        follow(boardStop, ready, total, atHome, rides - 1);
        for (let w = walks.start[boardStop]; w < walks.start[boardStop + 1]; w++) {
          follow(walks.to[w], ready - walks.seconds[w], total + walks.seconds[w], atHome, rides - 1);
        }
      }
    });
  };
  for (const stop of grid.within(home, HOME_WALK_METERS)) {
    const seconds = walkSeconds(network, stop, home);
    follow(stop, deadline - seconds, seconds, null, MAX_RIDES);
  }
  return lightest;
}

/** 묶음의 모든 차. 배차간격만 알면 첫차와 막차, 그리고 한 간격을 다 기다려도 되는 가장 늦은 시각을 본다. */
function vehicles({ patterns }: Network, p: number, board: number, alight: number, alightBy: number) {
  const length = patterns.start[p + 1] - patterns.start[p];
  if (patterns.trips[p] > 0) {
    return Array.from({ length: patterns.trips[p] }, (_, trip) => {
      const row = patterns.timesAt[p] + trip * length;
      return { ready: patterns.times[row + board] - BOARDING_MARGIN, arrive: patterns.times[row + alight] };
    });
  }
  const boardAfter = patterns.boardAfter[patterns.start[p] + board];
  const alightAfter = patterns.alightAfter[patterns.start[p] + alight];
  const found = [{ start: patterns.last[p], wait: patterns.lag[p] }];
  if (patterns.every[p] > 0) {
    found.push({ start: patterns.first[p], wait: patterns.lag[p] });
    const start = alightBy - alightAfter - patterns.every[p];
    if (start > patterns.first[p] && start < patterns.last[p]) found.push({ start, wait: patterns.every[p] });
  }
  return found.map(({ start, wait }) => ({
    ready: start + boardAfter - BOARDING_MARGIN,
    arrive: start + wait + alightAfter
  }));
}
