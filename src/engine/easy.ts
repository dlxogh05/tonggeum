import type { Point } from "../network/geo.ts";
import { walkSeconds, type Network } from "../network/network.ts";
import { MAX_RIDES, PLACE_WALK_METERS, type Curfews } from "./curfew.ts";
import { explore, unreached, walkOut, type Step } from "./explore.ts";
import { arriveAfter, homeWalks, postpone, type Route } from "./journey.ts";
import { arrival, latestTrip, NO_TRIP, readyTime } from "./trips.ts";
import { patternsThrough } from "./visits.ts";

/*
 * 길이 얼마나 힘든지는 걷는 시간(초)으로 잰다. 차를 한 번 타는 것은 5분 걷는 만큼 힘들고,
 * 1분 덜 걸을 수 있으면 3분 일찍 나서거나 3분 늦게 닿아도 된다고 본다.
 */
const RIDE_TOLL = 5 * 60;
const TIME_TOLL = 1 / 3;

/** 막차보다 이만큼까지만 일찍 나선다. */
export const MAX_HEAD_START = 60 * 60;
/** 차마다 이만큼 더 먼저 나가 있는다. */
export const SPARE = 3 * 60;
/** 이만큼은 덜 힘들어야 막차 길을 두고 다른 길을 권한다. */
export const EASE_WORTH = 5 * 60;

/** 어떤 정류장에서 집까지 남은 길 */
interface Rest {
  /** 이 정류장에 있어야 하는 시각 */
  by: number;
  /** 남은 길이 힘든 정도에, 집에 닿는 시각까지 더한 값 */
  toll: number;
  step: Step;
  next: Rest | null;
}

/** 막차 길 latest보다 조금 일찍 나서는 대신 덜 걷고 덜 갈아타는 길 */
export function findEasyRoute(network: Network, { home, deadline }: Curfews, place: Point, latest: Route): Route {
  const unhurried = postpone(network, latest, deadline, SPARE) ?? latest;
  const limit = tollOf(unhurried, latest.leave) - EASE_WORTH;
  return findLightest(network, home, deadline, place, latest.leave, limit) ?? unhurried;
}

/** 막차가 latest에 떠날 때, 이 길이 얼마나 힘든지 */
export function tollOf({ leave, arrive, steps }: Route, latest: number): number {
  const steady = steps.reduce((toll, step) => toll + (step.mode === "walk" ? step.seconds : RIDE_TOLL), 0);
  return steady + arrive * TIME_TOLL + leaveToll(leave, latest);
}

/** 일찍 나서는 만큼, 그리고 길에서 보내는 만큼 */
const leaveToll = (leave: number, latest: number) => (latest - 2 * leave) * TIME_TOLL;

/**
 * 집에서 거꾸로 훑어 limit보다 덜 힘든 길 가운데 가장 덜 힘든 길을 찾는다.
 * curfew.ts는 정류장마다 가장 늦은 시각 하나만 남기지만, 여기서는 더 일찍 떠나도 덜 힘들면 함께 들고 간다.
 */
function findLightest(
  network: Network,
  home: Point,
  deadline: number,
  place: Point,
  latest: number,
  limit: number
): Route | null {
  const { patterns, walks } = network;
  const placeWalk = new Map(
    network.grid.within(place, PLACE_WALK_METERS).map((stop) => [stop, walkSeconds(network, place, stop)])
  );
  const soonest = soonestArrivals(network, place, latest - MAX_HEAD_START, deadline);
  let lightest: Rest | null = null;
  const isHopeless = (stop: number, { by, toll }: Rest) =>
    by < soonest[stop] || toll + leaveToll(Math.min(by, latest), latest) >= limit;

  const boardings = new Pareto();
  const alightings = new Pareto();
  let ahead = new Map(
    [...homeWalks(network, home)].map(([stop, seconds]): [number, Rest[]] => [
      stop,
      [{ by: deadline - seconds, toll: seconds, step: { mode: "walk", seconds }, next: null }]
    ])
  );
  for (let rides = 1; rides <= MAX_RIDES && ahead.size > 0; rides++) {
    const boarded = new Map<number, Rest[]>();
    for (const [pattern, lastPosition] of patternsThrough(network, ahead.keys(), Math.max)) {
      const start = patterns.start[pattern];
      let onboard: { trip: number; toll: number; alightAt: number; next: Rest }[] = [];
      for (let position = lastPosition; position >= 0; position--) {
        const stop = patterns.stops[start + position];
        for (const { trip, toll, alightAt, next } of onboard) {
          const by = readyTime(patterns, pattern, trip, position) - SPARE;
          const step: Step = { mode: "board", pattern, trip, boardAt: position, alightAt };
          const rest = { by, toll, step, next };
          if (!isHopeless(stop, rest) && boardings.add(stop, rest)) append(boarded, stop, rest);
        }
        for (const next of ahead.get(stop) ?? []) {
          const trip = latestTrip(patterns, pattern, position, next.by);
          if (trip === NO_TRIP) continue;
          const arriveHome = next.next ? 0 : arrival(patterns, pattern, trip, position) + next.toll;
          const toll = next.toll + RIDE_TOLL + arriveHome * TIME_TOLL;
          if (onboard.some((other) => other.trip >= trip && other.toll <= toll)) continue;
          onboard = onboard.filter((other) => other.trip > trip || other.toll < toll);
          onboard.push({ trip, toll, alightAt: position, next });
        }
      }
    }

    ahead = new Map();
    const reach = (stop: number, rest: Rest) => {
      if (!isHopeless(stop, rest) && alightings.add(stop, rest)) append(ahead, stop, rest);
    };
    for (const [stop, rests] of boarded) {
      for (const rest of rests) {
        const seconds = placeWalk.get(stop);
        if (seconds !== undefined) {
          const whole = walkInto(rest, seconds);
          const toll = whole.toll + leaveToll(whole.by, latest);
          if (toll < limit) {
            limit = toll;
            lightest = whole;
          }
        }
        reach(stop, rest);
        for (let w = walks.start[stop]; w < walks.start[stop + 1]; w++) {
          reach(walks.to[w], walkInto(rest, walks.seconds[w]));
        }
      }
    }
  }
  if (!lightest) return null;

  const steps: Step[] = [];
  for (let at: Rest | null = lightest; at; at = at.next) steps.push(at.step);
  return { leave: lightest.by, arrive: arriveAfter(network, lightest.by, steps), steps };
}

const walkInto = (next: Rest, seconds: number): Rest => ({
  by: next.by - seconds,
  toll: next.toll + seconds,
  step: { mode: "walk", seconds },
  next
});

/** leave에 place를 나서면 정류장마다 아무리 빨라도 언제 닿는지 */
function soonestArrivals(network: Network, place: Point, leave: number, until: number): Int32Array {
  const soonest = unreached(network);
  const rounds = explore(network, walkOut(network, place, leave), MAX_RIDES - 1, () => until, soonest);
  while (!rounds.next().done);
  return soonest;
}

/** 정류장마다, 더 늦게 떠나면서 덜 힘들기까지 한 길이 없는 것만 남긴다. */
class Pareto {
  private readonly kept = new Map<number, Rest[]>();

  add(stop: number, rest: Rest): boolean {
    const kept = this.kept.get(stop) ?? [];
    if (kept.some(({ by, toll }) => by >= rest.by && toll <= rest.toll)) return false;
    this.kept.set(stop, [...kept.filter(({ by, toll }) => by > rest.by || toll < rest.toll), rest]);
    return true;
  }
}

function append(lists: Map<number, Rest[]>, stop: number, rest: Rest): void {
  const list = lists.get(stop);
  if (list) list.push(rest);
  else lists.set(stop, [rest]);
}
