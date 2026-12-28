import { distance, type Point } from "../network/geo.ts";
import { dashSeconds, walkMeters, walkSeconds, type Network } from "../network/network.ts";
import { HOME_WALK_METERS, MAX_RIDES, NEVER, type Curfews } from "./curfew.ts";
import { explore, setOut, stepsTo, walkOut, type Arrival } from "./explore.ts";
import { findRoute, postpone, type Route } from "./journey.ts";

/** 뛰어가 볼 만한 직선거리 */
const DASH_METERS = 1500;

/** 첫 차까지 뛰어갈 때의 막차 길. pace는 1km를 몇 초에 뛰는지 */
export function findDash(network: Network, curfews: Curfews, place: Point, pace: number): Route | null {
  const { home } = curfews;
  if (distance(place, home) <= HOME_WALK_METERS) return null;
  const stops = network.grid.within(place, DASH_METERS);
  const dash = (stop: number) =>
    Math.min(dashSeconds(network, place, stop, pace), walkSeconds(network, place, stop));
  let latest = NEVER;
  for (const { boardBy } of curfews.byRides) {
    for (const stop of stops) if (boardBy[stop] !== NEVER) latest = Math.max(latest, boardBy[stop] - dash(stop));
  }
  if (latest === NEVER) return null;
  return findRoute(network, place, home, latest, { curfews, start: setOut(stops, latest, dash) });
}

/** 집까지는 못 가도 갈 수 있는 데까지 간 길 */
export interface Shortcut {
  /** arrive는 stop에 닿는 시각이다. */
  route: Route;
  stop: number;
  /** stop에서 집까지 남은 거리 */
  meters: number;
}

/** 1km 가까워지려고 10분까지는 더 간다. */
const METERS_PER_SECOND = 1000 / (10 * 60);
/** 이만큼은 가까워져야 차를 탈 만하다. */
const SHORTCUT_WORTH = 2000;

/** 막차가 끊긴 뒤, leave에 나서서 남은 차로 집에 가장 가까이 가는 길 */
export function findShortcut(network: Network, place: Point, home: Point, leave: number): Shortcut | null {
  let nearest: { stop: number; meters: number; at: Arrival } | null = null;
  let least = walkMeters(network, place, home) - SHORTCUT_WORTH;
  const until = () => leave + least / METERS_PER_SECOND;
  for (const alighted of explore(network, walkOut(network, place, leave), { maxRides: MAX_RIDES, until })) {
    for (const [stop, at] of alighted) {
      const meters = walkMeters(network, stop, home);
      const cost = meters + (at.time - leave) * METERS_PER_SECOND;
      if (cost >= least) continue;
      least = cost;
      nearest = { stop, meters, at };
    }
  }
  if (!nearest) return null;
  const { stop, meters, at } = nearest;
  return { route: { leave, arrive: at.time, steps: stepsTo(at) }, stop, meters };
}

/** from부터 기다려 집에 가장 일찍 닿는 첫차 길. 그 차를 탈 수 있는 한 늦게 나선다. */
export function findFirstRoute(network: Network, place: Point, home: Point, from: number): Route | null {
  const soonest = findRoute(network, place, home, from);
  return soonest && postpone(network, soonest, soonest.arrive);
}
