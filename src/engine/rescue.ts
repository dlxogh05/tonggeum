import type { Point } from "../network/geo.ts";
import { dashSeconds, walkMeters, walkSeconds, type Network } from "../network/network.ts";
import { isStroll, NEVER, type Curfews } from "./curfew.ts";
import { setOut } from "./explore.ts";
import { findRoute, postpone, type Route } from "./journey.ts";

/** 뛰어가 볼 만한 직선거리 */
const DASH_METERS = 1500;

/** 첫 차까지 뛰어갈 때의 막차 길. pace는 1km를 몇 초에 뛰는지 */
export function findDash(network: Network, curfews: Curfews, place: Point, pace: number): Route | null {
  const { home } = curfews;
  if (isStroll(network, place, home)) return null;
  const stops = network.grid.within(place, DASH_METERS);
  const dash = (stop: number) =>
    Math.min(dashSeconds(network, place, stop, pace), walkSeconds(network, place, stop));
  let latest = NEVER;
  for (const { boardBy } of curfews.byRides) {
    for (const stop of stops) if (boardBy[stop] !== NEVER) latest = Math.max(latest, boardBy[stop] - dash(stop));
  }
  if (latest === NEVER) return null;
  const route = findRoute(network, place, home, latest, { curfews, start: setOut(stops, latest, dash) });
  const [run, ride] = route?.steps ?? [];
  if (run?.mode !== "walk" || ride?.mode !== "board") return route;
  const { patterns } = network;
  const meters = walkMeters(network, place, patterns.stops[patterns.start[ride.pattern] + ride.boardAt]);
  return { ...route!, steps: [{ ...run, meters }, ...route!.steps.slice(1)] };
}

/** from부터 기다려 집에 가장 일찍 닿는 첫차 길. 그 차를 탈 수 있는 한 늦게 나선다. */
export function findFirstRoute(network: Network, place: Point, home: Point, from: number): Route | null {
  const soonest = findRoute(network, place, home, from);
  return soonest && postpone(network, soonest, soonest.arrive);
}
