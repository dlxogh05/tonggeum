import type { Line } from "../network/format.ts";
import type { Network } from "../network/network.ts";
import { expectedDeparture, firstTrip, lastTrip } from "./trips.ts";
import { servicesOf } from "./visits.ts";

/** 한 정류장에 같은 노선이 언제 오는지 */
export interface Departures {
  /** 언제 오는지 아는 차. 이른 것부터 */
  times: number[];
  /** 배차간격만 알려진 노선이면 가장 촘촘할 때와 뜸할 때의 간격(초). times에는 첫차와 막차만 있다. */
  every: [number, number] | null;
}

/** from에서 to까지 가는 이 노선의 차가 from에 오는 시각 */
export function findDepartures(network: Network, line: Line, from: number, to: number): Departures {
  const { patterns } = network;
  const times = new Set<number>();
  const gaps: number[] = [];
  for (const { pattern, boardAt } of servicesOf(network, line, from, to)) {
    const count = patterns.trips[pattern];
    const trips = count > 0 ? Array.from({ length: count }, (_, i) => i) : [firstTrip(patterns, pattern), lastTrip(patterns, pattern)];
    for (const trip of trips) times.add(expectedDeparture(patterns, pattern, trip, boardAt));
    if (count === 0 && patterns.interval[pattern] > 0) gaps.push(patterns.interval[pattern]);
  }
  return {
    times: [...times].sort((a, b) => a - b),
    every: gaps.length > 0 ? [Math.min(...gaps), Math.max(...gaps)] : null
  };
}
