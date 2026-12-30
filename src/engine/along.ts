import { distance, type Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";
import type { Journey, Leg } from "./journey.ts";

/** 구간마다 언제 그 앞에 와 있는지. 버스나 열차면 기다리기 시작하는 때다. */
export function readyTimesOf({ leave, legs }: Journey): number[] {
  let time = leave;
  return legs.map((leg) => {
    const ready = time;
    time = leg.mode === "walk" ? time + leg.seconds : leg.arrive;
    return ready;
  });
}

/** 앞의 구간을 다 지나고 leg번째부터 남은 길 */
export const onwardFrom = (journey: Journey, leg: number): Journey => ({
  ...journey,
  leave: readyTimesOf(journey)[leg],
  legs: journey.legs.slice(leg)
});

/** 구간마다 지나는 곳. 걷는 구간은 두 끝만 있다. */
export function pathsOf(stops: Stops, from: Point, home: Point, legs: readonly Leg[]): Point[][] {
  const rides = legs.map((leg) => (leg.mode === "ride" ? leg.stops.map((stop) => pointOf(stops, stop)) : null));
  return legs.map((_, i) => rides[i] ?? [rides[i - 1]?.at(-1) ?? from, rides[i + 1]?.[0] ?? home]);
}

/** time에 몇 번째 구간의 어디쯤 있는지. 나서기 전이면 처음, 닿은 뒤면 끝에 있다. */
export function whereAt(journey: Journey, paths: readonly Point[][], time: number): { leg: number; place: Point } {
  const readyTimes = readyTimesOf(journey);
  const i = Math.max(readyTimes.findLastIndex((ready) => ready <= time), 0);
  const leg = journey.legs[i];
  const starts = leg.mode === "walk" ? readyTimes[i] : leg.depart + (leg.wait ?? 0);
  const ends = leg.mode === "walk" ? starts + leg.seconds : leg.arrive;
  return { leg: i, place: pointAlong(paths[i], (time - starts) / Math.max(ends - starts, 1)) };
}

/** 길을 share(0~1)만큼 갔을 때 있는 곳 */
function pointAlong(path: readonly Point[], share: number): Point {
  const lengths = path.slice(1).map((point, i) => distance(path[i], point));
  let left = Math.min(Math.max(share, 0), 1) * lengths.reduce((sum, length) => sum + length, 0);
  for (const [i, length] of lengths.entries()) {
    if (left <= length) {
      const [a, b] = [path[i], path[i + 1]];
      const part = length === 0 ? 0 : left / length;
      return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part };
    }
    left -= length;
  }
  return path.at(-1)!;
}
