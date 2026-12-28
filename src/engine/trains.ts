import type { Line } from "../network/format.ts";
import { distance } from "../network/geo.ts";
import { pointOf, type Network } from "../network/network.ts";
import { departure, lastTrip } from "./trips.ts";
import { servicesOf } from "./visits.ts";

/** 시각표에 있는 열차 한 편. 실시간 열차와 번호로 맞춘다. */
export interface Train {
  number: number;
  /** 종착역 */
  terminal: number;
  /** 기점부터 타는 곳까지 지나는 역과 시각. 급행이 서지 않고 지나치는 역도 있다. */
  approach: { stop: number; time: number }[];
  /** 내리는 곳에 닿는 시각 */
  arrive: number;
  /** 타는 곳에서 내리는 곳까지 가는 마지막 열차인지 */
  isLast: boolean;
}

/** 탈 시각에서 앞뒤로 이만큼 안에 오는 열차만 본다. */
const AROUND = 60 * 60;

/** depart 무렵 from에 와서 to까지 가는 이 노선의 열차. 시각표가 없는 노선이면 비어 있다. */
export function trainsAround(network: Network, line: Line, from: number, to: number, depart: number): Train[] {
  const { patterns } = network;
  const services = servicesOf(network, line, from, to).filter(({ pattern }) => patterns.trips[pattern] > 0);
  const last = Math.max(
    ...services.map(({ pattern, boardAt }) => departure(patterns, pattern, lastTrip(patterns, pattern), boardAt))
  );
  const between = rememberPassed(network, line);
  return services.flatMap(({ pattern, boardAt, alightAt }) => {
    const trips = Array.from({ length: patterns.trips[pattern] }, (_, trip) => trip).filter(
      (trip) => Math.abs(departure(patterns, pattern, trip, boardAt) - depart) <= AROUND
    );
    if (trips.length === 0) return [];
    const stops = patterns.stops.subarray(patterns.start[pattern], patterns.start[pattern + 1]);
    const passed = Array.from({ length: boardAt }, (_, i) => between(stops[i], stops[i + 1]));
    return trips.map((trip): Train => {
      const timeAt = (position: number) => departure(patterns, pattern, trip, position);
      const approach = [...stops.subarray(0, boardAt + 1)].flatMap((stop, i) => {
        const time = timeAt(i);
        const next = (passed[i] ?? []).map(({ stop, share }) => ({ stop, time: time + share * (timeAt(i + 1) - time) }));
        return [{ stop, time }, ...next];
      });
      return {
        number: patterns.numbers[patterns.numbersAt[pattern] + trip],
        terminal: stops.at(-1)!,
        approach,
        arrive: timeAt(alightAt),
        isLast: timeAt(boardAt) === last
      };
    });
  });
}

export function delayTrain(train: Train, seconds: number): Train {
  return {
    ...train,
    approach: train.approach.map(({ stop, time }) => ({ stop, time: time + seconds })),
    arrive: train.arrive + seconds
  };
}

/** 서지 않고 지나치는 역과, 앞뒤로 서는 두 역 사이를 얼마나 왔을 때 지나는지(0~1) */
interface Passed {
  stop: number;
  share: number;
}

/** 완행이 두 역을 이보다 멀리 돌아가면 순환선을 거꾸로 도는 열차다. */
const FARTHEST_DETOUR = 2;

/** 급행이 한 역에서 다음 역까지 지나치는 역을 완행 열차가 서는 역에서 찾는다. 한 번 찾은 것은 외워 둔다. */
function rememberPassed(network: Network, line: Line): (from: number, to: number) => Passed[] {
  const { patterns } = network;
  const known = new Map<string, Passed[]>();
  const find = (from: number, to: number): Passed[] => {
    const farthest = distance(pointOf(network, from), pointOf(network, to)) * FARTHEST_DETOUR;
    let most: Passed[] = [];
    for (const { pattern, boardAt, alightAt } of servicesOf(network, line, from, to)) {
      if (alightAt - boardAt - 1 <= most.length) continue;
      const start = patterns.start[pattern];
      const stops = [...patterns.stops.subarray(start + boardAt, start + alightAt + 1)];
      let meters = 0;
      const along = stops.map((stop, i) => (meters += i && distance(pointOf(network, stops[i - 1]), pointOf(network, stop))));
      if (meters <= farthest) most = stops.slice(1, -1).map((stop, i) => ({ stop, share: along[i + 1] / meters }));
    }
    return most;
  };
  return (from, to) => {
    const key = `${from} ${to}`;
    if (!known.has(key)) known.set(key, find(from, to));
    return known.get(key)!;
  };
}
