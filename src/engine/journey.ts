import type { Line } from "../network/format.ts";
import { distance, type Point } from "../network/geo.ts";
import { walkSeconds, type Network } from "../network/network.ts";
import {
  curfewsAt,
  HOME_WALK_METERS,
  isWorthwhile,
  NEVER,
  PLACE_WALK_METERS,
  TRANSFER_WORTH,
  type Curfews
} from "./curfew.ts";
import { arrival, departure, hasTimetable, lastTrip, nextTrip, NO_TRIP } from "./trips.ts";

export interface Journey {
  leave: number;
  /** 집에 닿는 시각. 배차간격만 아는 버스는 가장 오래 기다린 경우로 센다. */
  arrive: number;
  legs: Leg[];
}

export type Leg = Walk | Ride;

export interface Walk {
  mode: "walk";
  seconds: number;
}

export interface Ride {
  mode: "ride";
  line: Line;
  /** 차 앞에 적힌 행선지. 정류장 번호 */
  towards: number;
  /** 타는 곳부터 내리는 곳까지 지나는 정류장 */
  stops: number[];
  depart: number;
  arrive: number;
  /** 이 차를 놓치면 같은 노선은 끝이다. */
  isLast: boolean;
  /** 배차간격(초). 있으면 depart는 차가 오는 시각이 아니라 기다리기 시작하는 시각이다. */
  wait?: number;
  /** 정류장별 시각이 공개되지 않아 거리로 추정했다. */
  estimated: boolean;
}

/** place에서 집에 가는 막차 길. 맨 앞이 가장 늦게 떠나는 길이고, 뒤로 갈수록 일찍 떠나는 대신 덜 갈아탄다. */
export function findLastJourneys(network: Network, curfews: Curfews, place: Point): Journey[] {
  const journeys: Journey[] = [];
  let latest = NEVER;
  curfewsAt(network, curfews, place).forEach((leave, rides) => {
    if (!isWorthwhile(leave, latest)) return;
    latest = leave;
    const journey = findJourney(network, place, curfews.home, leave, rides);
    if (journey) journeys.unshift(journey);
  });
  return journeys;
}

/** 아직 닿지 못한 곳의 시각. 다른 어떤 시각보다 늦다. */
const UNREACHED = 0x7fffffff;

/** 정류장에 닿은 순간. previous를 따라가면 지나온 길이 된다. */
interface Arrival {
  time: number;
  previous?: Arrival;
  leg: Walk | Boarding;
}

interface Boarding {
  mode: "board";
  pattern: number;
  trip: number;
  boardAt: number;
  alightAt: number;
}

/** leave에 place를 나서서 집에 가장 일찍 닿는 길. curfew.ts와 반대로 시간 순서대로 훑는다. */
export function findJourney(
  network: Network,
  place: Point,
  home: Point,
  leave: number,
  maxRides: number
): Journey | null {
  const { patterns, walks } = network;
  let atHome: Arrival | undefined;
  if (distance(place, home) <= HOME_WALK_METERS) {
    const seconds = walkSeconds(network, place, home);
    atHome = { time: leave + seconds, leg: { mode: "walk", seconds } };
  }

  const homeWalk = new Map(
    network.grid.within(home, HOME_WALK_METERS).map((stop) => [stop, walkSeconds(network, stop, home)])
  );
  const best = new Int32Array(network.count).fill(UNREACHED);
  const bestAlighting = new Int32Array(network.count).fill(UNREACHED);
  let reached = new Map<number, Arrival>();
  const reach = (stop: number, arrival: Arrival) => {
    if (arrival.time >= best[stop]) return;
    best[stop] = arrival.time;
    reached.set(stop, arrival);
  };
  for (const stop of network.grid.within(place, PLACE_WALK_METERS)) {
    const seconds = walkSeconds(network, place, stop);
    reach(stop, { time: leave + seconds, leg: { mode: "walk", seconds } });
  }

  for (let rides = 1; rides <= maxRides; rides++) {
    const alighted = new Map<number, Arrival>();
    for (const [pattern, firstPosition] of patternsThrough(network, reached.keys())) {
      const start = patterns.start[pattern];
      let trip = NO_TRIP;
      let boardAt = 0;
      let previous: Arrival | undefined;
      for (let position = firstPosition; position < patterns.start[pattern + 1] - start; position++) {
        const stop = patterns.stops[start + position];
        if (previous) {
          const time = arrival(patterns, pattern, trip, position);
          if (time < bestAlighting[stop] && (!atHome || time < atHome.time)) {
            bestAlighting[stop] = time;
            alighted.set(stop, { time, previous, leg: { mode: "board", pattern, trip, boardAt, alightAt: position } });
          }
        }
        const here = reached.get(stop);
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

    reached = new Map();
    let soonest: Arrival | undefined;
    for (const [stop, previous] of alighted) {
      reach(stop, previous);
      for (let w = walks.start[stop]; w < walks.start[stop + 1]; w++) {
        const seconds = walks.seconds[w];
        reach(walks.to[w], { time: previous.time + seconds, previous, leg: { mode: "walk", seconds } });
      }
      const seconds = homeWalk.get(stop);
      if (seconds !== undefined && (!soonest || previous.time + seconds < soonest.time)) {
        soonest = { time: previous.time + seconds, previous, leg: { mode: "walk", seconds } };
      }
    }
    if (soonest && (!atHome || soonest.time <= atHome.time - TRANSFER_WORTH)) atHome = soonest;
  }
  return atHome ? { leave, arrive: atHome.time, legs: retrace(network, atHome) } : null;
}

/** 정류장들을 지나는 묶음마다, 그 가운데 가장 앞에 있는 순번 */
function patternsThrough({ visits }: Network, stops: Iterable<number>): Map<number, number> {
  const firstPosition = new Map<number, number>();
  for (const stop of stops) {
    for (let v = visits.start[stop]; v < visits.start[stop + 1]; v++) {
      const known = firstPosition.get(visits.pattern[v]) ?? Infinity;
      firstPosition.set(visits.pattern[v], Math.min(known, visits.position[v]));
    }
  }
  return firstPosition;
}

function retrace(network: Network, atHome: Arrival): Leg[] {
  const legs: Leg[] = [];
  for (let at: Arrival | undefined = atHome; at; at = at.previous) {
    legs.unshift(at.leg.mode === "walk" ? at.leg : toRide(network, at.leg));
  }
  return legs;
}

function toRide(network: Network, { pattern, trip, boardAt, alightAt }: Boarding): Ride {
  const { patterns } = network;
  const stops = patterns.stops.subarray(patterns.start[pattern], patterns.start[pattern + 1]);
  const turn = patterns.turn[pattern];
  const depart = departure(patterns, pattern, trip, boardAt);
  return {
    mode: "ride",
    line: network.lines[patterns.line[pattern]],
    towards: boardAt < turn ? stops[turn] : stops.at(-1)!,
    stops: [...stops.subarray(boardAt, alightAt + 1)],
    depart,
    arrive: arrival(patterns, pattern, trip, alightAt),
    isLast: depart === lastDeparture(network, patterns.line[pattern], stops[boardAt], stops[alightAt]),
    wait: hasTimetable(patterns, pattern) || trip === lastTrip(patterns, pattern) ? undefined : patterns.every[pattern],
    estimated: patterns.estimated[pattern] === 1
  };
}

/** 같은 노선이라도 행선지가 다른 차는 묶음이 다르다. from에서 to까지 가는 차를 모두 보고 막차를 찾는다. */
function lastDeparture({ patterns, visits }: Network, line: number, from: number, to: number): number {
  let latest = NEVER;
  for (let v = visits.start[from]; v < visits.start[from + 1]; v++) {
    const pattern = visits.pattern[v];
    if (patterns.line[pattern] !== line) continue;
    const position = visits.position[v];
    const rest = patterns.stops.subarray(patterns.start[pattern] + position + 1, patterns.start[pattern + 1]);
    if (rest.includes(to)) {
      latest = Math.max(latest, departure(patterns, pattern, lastTrip(patterns, pattern), position));
    }
  }
  return latest;
}
