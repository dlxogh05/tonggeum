import type { Line } from "../network/format.ts";
import type { Point } from "../network/geo.ts";
import { pointOf, stopsNear, walkSeconds, withoutLine, type Network } from "../network/network.ts";
import {
  curfewsAt,
  HOME_WALK_METERS,
  isStroll,
  isWorthwhile,
  MAX_RIDES,
  NEVER,
  TRANSFER_WORTH,
  type Curfews
} from "./curfew.ts";
import { explore, stepsTo, walkOut, type Arrival, type Boarding, type Step, type Walk } from "./explore.ts";
import {
  arrival,
  departure,
  expectedDeparture,
  firstTrip,
  isExact,
  lastTrip,
  latestTrip,
  nextTrip,
  NO_TRIP,
  readyTime
} from "./trips.ts";
import { delayTrain, trainsAround, type Train } from "./trains.ts";
import { servicesOf, type Service } from "./visits.ts";

/** 집까지 가는 길. 화면에는 toJourney로 풀어서 보인다. */
export interface Route {
  leave: number;
  /** 늦어도 집에 닿는 시각. 막차가 늦게 오는 것까지 셌다. */
  arrive: number;
  steps: Step[];
}

export interface Journey {
  leave: number;
  arrive: number;
  legs: Leg[];
}

export type { Walk } from "./explore.ts";
export type Leg = Walk | Ride;

export interface Ride {
  mode: "ride";
  line: Line;
  /** 차 앞에 적힌 행선지. 정류장 번호 */
  towards: number;
  /** 타는 곳부터 내리는 곳까지 지나는 정류장 */
  stops: number[];
  depart: number;
  arrive: number;
  /** 같은 노선의 첫차가 타는 곳에 오는 시각 */
  opensAt: number;
  /** 이 차를 놓치면 같은 노선은 끝이다. */
  isLast: boolean;
  /** 타고 가는 시간(초) */
  aboard: number;
  /** 언제 올지 모르는 차를 평소에 기다리는 시간(초). 있으면 depart는 차가 오는 시각이 아니라 기다리기 시작하는 시각이다. */
  wait?: number;
  /** wait가 있을 때의 배차간격(초) */
  every?: number;
  /** 정류장별 시각이 어림이다. */
  estimated: boolean;
  /** 추정한 depart보다 이만큼(초)까지 늦게 올 수 있다. 시각을 알면 0 */
  slack: number;
  /** 차가 타는 곳에 오기까지 지나는 정류장. 맨 뒤가 타는 곳이다. */
  approach: Approach[];
  /** 내리는 곳이 공식 노선에서 몇 번째 정류장인지. 지하철은 모두 0이다. */
  alightOrder: number;
  /** 이 차 앞뒤로 다니는 같은 노선의 열차. 지하철에만 있다. */
  trains: Train[];
}

export interface Approach {
  stop: number;
  /** 공식 노선에서 몇 번째 정류장인지. 지하철은 모두 0이다. */
  order: number;
}

/** place에서 집에 가는 막차 길. 맨 앞이 가장 늦게 떠나는 길이고, 뒤로 갈수록 일찍 떠나는 대신 덜 갈아탄다. */
export function findLastRoutes(network: Network, curfews: Curfews, place: Point): Route[] {
  const routes: Route[] = [];
  let latest = NEVER;
  curfewsAt(network, curfews, place).forEach((leave, rides) => {
    if (!isWorthwhile(leave, latest)) return;
    latest = leave;
    const route = findRoute(network, place, curfews.home, leave, { maxRides: rides, curfews });
    if (route) routes.unshift(route);
  });
  return routes;
}

interface Limits {
  maxRides?: number;
  /** 있으면 여기서 셈한 마감까지 닿는 길만 찾는다. 집에 갈 수 없는 정류장은 건너뛰어서 훨씬 빠르다. */
  curfews?: Curfews;
  /** 처음 탈 만한 정류장에 닿는 시각. 없으면 걸어간다. */
  start?: Map<number, Arrival>;
}

/** leave에 place를 나서서 집에 가장 일찍 닿는 길. place는 정류장 번호여도 된다. */
export function findRoute(
  network: Network,
  place: number | Point,
  home: Point,
  leave: number,
  { maxRides = MAX_RIDES, curfews, start = walkOut(network, pointOf(network, place), leave) }: Limits = {}
): Route | null {
  const by = curfews?.deadline ?? Infinity;
  let atHome: Arrival | undefined;
  if (isStroll(network, place, home)) {
    const seconds = walkSeconds(network, place, home);
    if (leave + seconds <= by) atHome = { time: leave + seconds, step: { mode: "walk", seconds } };
  }

  const homeWalk = homeWalks(network, home);
  const reach = { maxRides, until: () => atHome?.time ?? by, latest: curfews?.latest };
  for (const alighted of explore(network, start, reach)) {
    let soonest: Arrival | undefined;
    for (const [stop, previous] of alighted) {
      const seconds = homeWalk.get(stop);
      if (seconds === undefined) continue;
      const time = previous.time + seconds;
      if (time <= by && (!soonest || time < soonest.time)) {
        soonest = { time, previous, step: { mode: "walk", seconds } };
      }
    }
    if (soonest && (!atHome || soonest.time <= atHome.time - TRANSFER_WORTH)) atHome = soonest;
  }
  return atHome ? { leave, arrive: atHome.time, steps: stepsTo(atHome) } : null;
}

/** 처음 타는 버스를 바꿔 가며 찾는 길의 수 */
const CHOICES = 3;
/** 가장 일찍 닿는 길보다 이만큼 넘게 늦으면, 버스가 바로 와도 낫지 않다. */
const FAR_LATER = 30 * 60;

/**
 * leave에 나서서 가장 일찍 닿는 길과, 처음 타는 버스가 그와 다른 길들.
 * 배차간격만 아는 버스는 언제 올지 몰라서, 지금 오는 버스를 보고 고를 수 있게 몇 가지를 찾는다.
 */
export function findChoices(network: Network, place: Point, home: Point, leave: number): Route[] {
  const found: Route[] = [];
  let rest = network;
  while (found.length < CHOICES) {
    const route = findRoute(rest, place, home, leave);
    if (!route || route.arrive > (found[0] ?? route).arrive + FAR_LATER) break;
    found.push(route);
    const first = route.steps.find((step) => step.mode === "board");
    if (!first || network.lines[network.patterns.line[first.pattern]].kind === "지하철") break;
    rest = withoutLine(rest, network.patterns.line[first.pattern]);
  }
  return found;
}

/** 집까지 걸어갈 만한 정류장과 걸리는 시간 */
export function homeWalks(network: Network, home: Point): Map<number, number> {
  return new Map(stopsNear(network, home, HOME_WALK_METERS).map((stop) => [stop, walkSeconds(network, stop, home)]));
}

/**
 * 같은 곳에서 같은 노선을 타되, arriveBy까지만 닿으면 되니 가장 늦게 나선다.
 * 차마다 spare초씩 더 먼저 나가 있는다.
 */
export function postpone(network: Network, { steps }: Route, arriveBy: number, spare = 0): Route | null {
  let by = arriveBy;
  for (const step of [...steps].reverse()) {
    if (step.mode === "walk") {
      by -= step.seconds;
      continue;
    }
    const ready = latestReady(network, step, by);
    if (ready === NEVER) return null;
    by = ready - spare;
  }
  return replay(network, by, steps);
}

/** by까지 내려 주는 같은 노선의 차를 타려면 언제까지 나와 있어야 하는지 */
function latestReady(network: Network, boarding: Boarding, by: number): number {
  const { patterns } = network;
  let latest = NEVER;
  for (const { pattern, boardAt, alightAt } of sameLine(network, boarding)) {
    const trip = latestTrip(patterns, pattern, alightAt, by);
    if (trip !== NO_TRIP) latest = Math.max(latest, readyTime(patterns, pattern, trip, boardAt));
  }
  return latest;
}

/** leave에 나서서, 같은 곳에서 같은 노선을 먼저 오는 대로 탄다. 하나라도 끊겼으면 갈 수 없다. */
export function replay(network: Network, leave: number, steps: readonly Step[]): Route | null {
  const { patterns } = network;
  const taken: Step[] = [];
  let time = leave;
  for (const step of steps) {
    if (step.mode === "walk") {
      time += step.seconds;
      taken.push(step);
      continue;
    }
    let soonest: Boarding | null = null;
    let arrive = Infinity;
    for (const service of sameLine(network, step)) {
      const trip = nextTrip(patterns, service.pattern, service.boardAt, time);
      if (trip === NO_TRIP) continue;
      const there = arrival(patterns, service.pattern, trip, service.alightAt);
      if (there >= arrive) continue;
      soonest = { mode: "board", trip, ...service };
      arrive = there;
    }
    if (!soonest) return null;
    taken.push(soonest);
    time = arrive;
  }
  return { leave, arrive: time, steps: taken };
}

function sameLine(network: Network, { pattern, boardAt, alightAt }: Boarding): Service[] {
  const { patterns, lines } = network;
  const [from, to] = [boardAt, alightAt].map((position) => patterns.stops[patterns.start[pattern] + position]);
  return servicesOf(network, lines[patterns.line[pattern]], from, to);
}

/** 차를 실제로 보고 알게 된 것 */
export type Seen = Pick<Ride, "depart" | "arrive" | "towards">;

/** 처음 타는 차가 실제로 언제 오고 언제 내려 주는지 알 때의 길. 내린 뒤부터 다시 찾는다. */
export function retime(network: Network, { leave, legs }: Journey, home: Point, seen: Seen): Journey | null {
  const first = legs.findIndex((leg) => leg.mode === "ride");
  const ride = legs[first] as Ride;
  const onward = findOnward(network, ride.stops.at(-1)!, home, seen.arrive);
  if (!onward) return null;
  const rest = toJourney(network, onward);
  const boarded = { ...ride, ...seen, aboard: seen.arrive - seen.depart, wait: undefined, slack: 0 };
  return { leave, arrive: rest.arrive, legs: [...legs.slice(0, first), boarded, ...rest.legs] };
}

/** time에 stop에서 내려 집까지 이어 가는 길 */
function findOnward(network: Network, stop: number, home: Point, time: number): Route | null {
  const { walks } = network;
  const start = new Map<number, Arrival>([[stop, { time, step: { mode: "walk", seconds: 0 } }]]);
  for (let w = walks.start[stop]; w < walks.start[stop + 1]; w++) {
    const seconds = walks.seconds[w];
    start.set(walks.to[w], { time: time + seconds, step: { mode: "walk", seconds } });
  }
  const route = findRoute(network, stop, home, time, { start });
  return route && { ...route, steps: route.steps.filter((step) => step.mode !== "walk" || step.seconds > 0) };
}

/** 다음 날 시각표에서 찾은 길을 오늘 밤에 이어지는 시각으로 옮긴다. */
export function delay({ leave, arrive, legs }: Journey, seconds: number): Journey {
  return {
    leave: leave + seconds,
    arrive: arrive + seconds,
    legs: legs.map((leg) => {
      if (leg.mode === "walk") return leg;
      const { depart, arrive, opensAt, trains } = leg;
      return {
        ...leg,
        depart: depart + seconds,
        arrive: arrive + seconds,
        opensAt: opensAt + seconds,
        trains: trains.map((train) => delayTrain(train, seconds))
      };
    })
  };
}

/** 차가 늦거나 오래 기다리는 것은 갈아탈 수 있는지 볼 때만 센다. 보여 주는 시각은 평소에 걸리는 대로다. */
export function toJourney(network: Network, { leave, steps }: Route): Journey {
  let time = leave;
  const legs = steps.map((step): Leg => {
    const leg = step.mode === "walk" ? step : toRide(network, step, time);
    time = leg.mode === "walk" ? time + leg.seconds : leg.arrive;
    return leg;
  });
  return { leave, arrive: time, legs };
}

function toRide(network: Network, { pattern, trip, boardAt, alightAt }: Boarding, readyAt: number): Ride {
  const { patterns } = network;
  const line = network.lines[patterns.line[pattern]];
  const stops = patterns.stops.subarray(patterns.start[pattern], patterns.start[pattern + 1]);
  const turn = patterns.turn[pattern];
  const knowsTime = isExact(patterns, pattern, trip);
  const alightedAt = expectedDeparture(patterns, pattern, trip, alightAt);
  const aboard = alightedAt - expectedDeparture(patterns, pattern, trip, boardAt);
  const every = patterns.interval[pattern];
  const depart = knowsTime ? departure(patterns, pattern, trip, boardAt) : readyAt;
  const visit = patterns.start[pattern] + boardAt;
  const [first, last] = serviceHours(network, line, stops[boardAt], stops[alightAt]);
  return {
    mode: "ride",
    line,
    towards: boardAt < turn ? stops[turn] : stops.at(-1)!,
    stops: [...stops.subarray(boardAt, alightAt + 1)],
    depart,
    arrive: knowsTime ? alightedAt : depart + every / 2 + aboard,
    opensAt: first,
    isLast: knowsTime && depart === last,
    aboard,
    ...(knowsTime ? {} : { wait: every / 2, every }),
    estimated: patterns.estimated[pattern] === 1,
    slack: knowsTime ? patterns.alightAfter[visit] - patterns.boardAfter[visit] : 0,
    approach: approachTo(network, pattern, boardAt),
    alightOrder: patterns.order[patterns.start[pattern] + alightAt],
    trains: line.kind === "지하철" ? trainsAround(network, line, stops[boardAt], stops[alightAt], depart) : []
  };
}

/** from에서 to로 가는 이 노선의 첫차와 막차가 from을 떠나는 시각 */
function serviceHours(network: Network, line: Line, from: number, to: number): [number, number] {
  const { patterns } = network;
  const services = servicesOf(network, line, from, to);
  const departures = (tripOf: typeof firstTrip) =>
    services.map(({ pattern, boardAt }) => departure(patterns, pattern, tripOf(patterns, pattern), boardAt));
  return [Math.min(...departures(firstTrip)), Math.max(...departures(lastTrip))];
}

/** 다가오는 차가 이보다 멀리 있으면 지도에 그리지 않는다. */
const APPROACH_STOPS = 40;

/** 가는 길과 오는 길이 다른 묶음으로 나뉜 버스도 공식 순번으로 이어 붙인다. */
function approachTo({ patterns, lines }: Network, pattern: number, boardAt: number): Approach[] {
  const visitsOf = (p: number, count = patterns.start[p + 1] - patterns.start[p]): Approach[] =>
    Array.from({ length: count }, (_, i) => ({
      stop: patterns.stops[patterns.start[p] + i],
      order: patterns.order[patterns.start[p] + i]
    }));
  const own = visitsOf(pattern, boardAt + 1);
  const line = patterns.line[pattern];
  if (!lines[line].route || own[0].order === 1) return own.slice(-APPROACH_STOPS);

  const before = new Map<number, Approach>();
  for (let p = 0; p < patterns.count; p++) {
    if (patterns.line[p] !== line) continue;
    for (const visit of visitsOf(p)) if (visit.order < own[0].order) before.set(visit.order, visit);
  }
  return [...[...before.values()].sort((a, b) => a.order - b.order), ...own].slice(-APPROACH_STOPS);
}
