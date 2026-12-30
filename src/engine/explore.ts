import type { Point } from "../network/geo.ts";
import { stopsNear, walkSeconds, type Network } from "../network/network.ts";
import { PLACE_WALK_METERS } from "./curfew.ts";
import { arrival, nextTrip, NO_TRIP } from "./trips.ts";
import { StopList, Sweep, type Service } from "./visits.ts";

/** 정류장에 닿은 순간. previous를 따라가면 지나온 길이 된다. */
export interface Arrival {
  time: number;
  previous?: Arrival;
  step: Step;
}

export type Step = Walk | Boarding;

export interface Walk {
  mode: "walk";
  seconds: number;
  /** 뛰어갈 때의 거리 */
  meters?: number;
}

export interface Boarding extends Service {
  mode: "board";
  trip: number;
}

/** leave에 나서서 정류장마다 secondsTo만큼 걸려 닿는다. */
export function setOut(
  stops: readonly number[],
  leave: number,
  secondsTo: (stop: number) => number
): Map<number, Arrival> {
  return new Map(
    stops.map((stop) => {
      const seconds = secondsTo(stop);
      return [stop, { time: leave + seconds, step: { mode: "walk", seconds } }];
    })
  );
}

/** leave에 place를 나서서 걸어 닿는 정류장 */
export function walkOut(network: Network, place: Point, leave: number): Map<number, Arrival> {
  return setOut(stopsNear(network, place, PLACE_WALK_METERS), leave, (stop) => walkSeconds(network, place, stop));
}

/** 정류장마다 가장 이른 시각을 적을 표. 아직 닿지 못한 곳은 다른 어떤 시각보다 늦다. */
export const unreached = ({ count }: Network) => new Int32Array(count).fill(0x7fffffff);

export interface Reach {
  maxRides: number;
  /** 이보다 늦게 닿는 곳은 보지 않는다. */
  until(): number;
  /** 정류장마다 이보다 늦게 닿으면 쓸모없는 시각. 막차 시각을 넣으면 집에 갈 수 있는 곳만 본다. */
  latest?: Int32Array;
  /** 다 훑고 나면 정류장마다 가장 일찍 닿는 시각이 남는다. */
  soonest?: Int32Array;
}

/**
 * start에서 차를 한 번, 두 번, … 타고 내리는 정류장. 차례마다 앞 차례보다 일찍 닿는 곳만 내놓는다.
 * curfew.ts와 반대로 시간 순서대로 훑는다.
 */
export function* explore(
  network: Network,
  start: Map<number, Arrival>,
  { maxRides, until, latest, soonest = unreached(network) }: Reach
): Generator<Map<number, Arrival>> {
  const { patterns, walks, count } = network;
  const soonestAlighting = unreached(network);
  /** 직전 바퀴에서 더 일찍 닿게 된 정류장과, 거기에 닿은 순간 */
  const reached = new StopList(count);
  const reachedAt = new Array<Arrival | null>(count).fill(null);
  const isUseful = (stop: number, time: number) => !latest || time <= latest[stop];
  const reach = (stop: number, arrival: Arrival) => {
    if (arrival.time >= soonest[stop] || !isUseful(stop, arrival.time)) return;
    if (!reachedAt[stop]) reached.add(stop);
    reachedAt[stop] = arrival;
    soonest[stop] = arrival.time;
  };
  start.forEach((arrival, stop) => reach(stop, arrival));

  const sweep = new Sweep(network);
  for (let rides = 1; rides <= maxRides; rides++) {
    const alighted = new Map<number, Arrival>();
    sweep.gather(reached, Math.min);
    for (let i = 0; i < sweep.count; i++) {
      const pattern = sweep.patterns[i];
      const start = patterns.start[pattern];
      const length = patterns.start[pattern + 1] - start;
      let trip = NO_TRIP;
      let boardAt = 0;
      let previous: Arrival | null = null;
      for (let position = sweep.take(pattern); position < length; position++) {
        const stop = patterns.stops[start + position];
        if (previous) {
          const time = arrival(patterns, pattern, trip, position);
          if (time < soonestAlighting[stop] && time <= until() && isUseful(stop, time)) {
            soonestAlighting[stop] = time;
            alighted.set(stop, { time, previous, step: { mode: "board", pattern, trip, boardAt, alightAt: position } });
          }
        }
        const here = reachedAt[stop];
        if (!here) continue;
        const next = nextTrip(patterns, pattern, position, here.time);
        if (next === NO_TRIP) continue;
        // 같은 차를 탄다면 먼저 닿은 정류장, 곧 덜 걷는 곳에서 탄다.
        if (!previous || next < trip || (next === trip && here.time < previous.time)) {
          trip = next;
          boardAt = position;
          previous = here;
        }
      }
    }
    if (alighted.size === 0) return;
    yield alighted;

    for (let i = 0; i < reached.count; i++) reachedAt[reached.stops[i]] = null;
    reached.clear();
    for (const [stop, previous] of alighted) {
      reach(stop, previous);
      for (let w = walks.start[stop]; w < walks.start[stop + 1]; w++) {
        const seconds = walks.seconds[w];
        const time = previous.time + seconds;
        if (time >= soonest[walks.to[w]]) continue;
        reach(walks.to[w], { time, previous, step: { mode: "walk", seconds } });
      }
    }
  }
}

/** 닿기까지 밟은 걸음 */
export function stepsTo(last: Arrival): Step[] {
  const steps: Step[] = [];
  for (let at: Arrival | undefined = last; at; at = at.previous) steps.unshift(at.step);
  return steps;
}
