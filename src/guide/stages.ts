import { readyTimesOf } from "../engine/along.ts";
import type { Journey, Ride } from "../engine/journey.ts";
import { distance, type Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";
import { isLastOf, type Approaching, type Live } from "../live/approaching.ts";
import type { Reach } from "./chase.ts";

/** 길안내의 한 단계. 타러 가거나, 타고 가거나, 내려서 집까지 걷는다. */
export type Stage =
  | { kind: "board"; ride: Ride; /** 이 단계부터의 나머지 길 */ onward: Journey }
  | { kind: "ride"; ride: Ride }
  | { kind: "home"; seconds: number };

/** 걷는 구간은 그 뒤에 탈 차를 잡는 단계에 합친다. */
export function stagesOf(journey: Journey): Stage[] {
  const readyTimes = readyTimesOf(journey);
  return journey.legs.flatMap((leg, i): Stage[] => {
    const next = journey.legs[i + 1];
    if (leg.mode === "walk") {
      return next ? [] : [{ kind: "home", seconds: leg.seconds }];
    }
    const from = i > 0 && journey.legs[i - 1].mode === "walk" ? i - 1 : i;
    const onward = { ...journey, leave: readyTimes[from], legs: journey.legs.slice(from) };
    return [
      { kind: "board", ride: leg, onward },
      { kind: "ride", ride: leg }
    ];
  });
}

/** 잡으러 갈 차 */
export interface Target {
  /** 타는 곳에 오는 시각 */
  arrival: number;
  /** 실시간으로 본 차. 시각표만 알면 null */
  seen: Approaching | null;
  isLast: boolean;
}

/** 차가 서 있는 동안에는 탈 수 있다. */
const DWELL = 20;
/** 타려던 차보다 이만큼 늦은 차까지는 서두르지 않고 그 차를 탄다. */
const LATER = 3 * 60;
/** 실시간으로 본 마지막 차보다 이만큼은 뒤에 와야 시각표의 다른 차다. */
const APART = 90;

/**
 * 잡으러 갈 차와, 놓치면 탈 다음 차. 지금처럼 가서 탈 수 있으면 그 차를, 아니면 뛰어서 탈 수 있는 차를 고른다.
 * 배차간격만 알고 오는 차도 안 보이면 null
 */
export function targetOf(ride: Ride, live: Live | null, { steady, running }: Reach): [Target | null, Target | null] {
  const coming = comingTo(ride, live);
  const canCatch = (reach: number) => coming.find(({ arrival }) => arrival + DWELL >= reach);
  const easy = canCatch(steady);
  const target = easy && easy.arrival <= ride.depart + LATER ? easy : (canCatch(running) ?? coming.at(-1) ?? null);
  return [target, (target && coming.find(({ arrival }) => arrival > target.arrival)) ?? null];
}

/** 실시간으로 보이는 차, 그 뒤로는 시각표에 있는 차. 먼저 오는 것부터 */
function comingTo(ride: Ride, live: Live | null): Target[] {
  const seen = (live?.vehicles ?? []).flatMap((vehicle): Target[] =>
    vehicle.arrival === null ? [] : [{ arrival: vehicle.arrival, seen: vehicle, isLast: vehicle.isLast }]
  );
  // 막차가 오는 것이 보이면 시각표에 남은 차는 바로 그 차다.
  const isLastSeen = seen.some((target) => isLastOf(ride, target.seen!));
  const known = isLastSeen ? Infinity : Math.max(...seen.map(({ arrival }) => arrival + APART), 0);
  const planned: Target[] =
    ride.trains.length > 0
      ? ride.trains.map(({ approach, isLast }) => ({ arrival: approach.at(-1)!.time, seen: null, isLast }))
      : ride.wait
        ? []
        : [{ arrival: ride.depart, seen: null, isLast: ride.isLast }];
  return [...seen, ...planned.filter(({ arrival }) => arrival >= known)].sort((a, b) => a.arrival - b.arrival);
}

/** 이보다 멀면 노선에서 벗어난 것이라 어디쯤인지 말하지 않는다. */
const ON_ROUTE = 500;

/** 타고 가는 동안 내릴 곳까지 남은 정류장 수. 알 수 없으면 null */
export function stopsLeft({ stops: route }: Ride, stops: Stops, place: Point): number | null {
  const away = route.map((stop) => distance(place, pointOf(stops, stop)));
  const nearest = Math.min(...away);
  return nearest > ON_ROUTE ? null : route.length - 1 - away.indexOf(nearest);
}
