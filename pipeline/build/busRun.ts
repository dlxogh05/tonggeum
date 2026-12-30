import type { LineKind } from "../../src/network/format.ts";
import { distance, toPlane, type LatLon } from "../../src/network/geo.ts";

/*
 * 서울 간선·지선버스 758개 구간(노선을 회차 전후로 나눈 것)의 막차 통과 시각에 맞춘 값이다.
 * 구간 전체로 보면 85%가 추정의 0.85~1.25배 안에 든다.
 */
const MINUTES_PER_STOP = 0.65;
const MINUTES_PER_KM = 2;
/** 1.5km 넘게 서지 않으면 큰길이나 고속도로를 달리는 구간이다. */
const EXPRESS_FROM_KM = 1.5;
const EXPRESS_MINUTES_PER_KM = 1;

/** 다른 종류의 버스가 추정보다 얼마나 빠른지. 경기버스에서 잰 중앙값이다(gyeonggiBus.ts의 measurePace). */
export const TYPICAL_PACE: Partial<Record<LineKind, number>> = { 광역: 0.8, 일반: 0.9 };

/** 첫 정류장부터 각 정류장까지 걸리는 시간을 거리로 추정한다(분, 소수). */
export function estimateMinutes(stops: readonly LatLon[]): number[] {
  let total = 0;
  return stops.map((stop, i) => {
    if (i > 0) {
      const km = distance(toPlane(stops[i - 1]), toPlane(stop)) / 1000;
      total += MINUTES_PER_STOP + Math.min(km, EXPRESS_FROM_KM) * MINUTES_PER_KM;
      total += Math.max(km - EXPRESS_FROM_KM, 0) * EXPRESS_MINUTES_PER_KM;
    }
    return total;
  });
}

export interface BusRun {
  /** 첫 정류장을 지나는 시각 */
  start: number;
  /** 첫 정류장부터 걸린 시간 */
  minutes: number[];
}

/** 정류장 절반은 시각이 맞아야 믿는다. */
const MIN_TRUSTED = 0.5;

/**
 * 정류장마다 적힌 통과 시각으로 버스 한 대의 운행을 복원한다.
 * 원본에는 빈칸과 엉뚱한 시각이 섞여 있어서, 서로 앞뒤가 맞는 시각을 가장 많이 남기고 나머지는 사이를 채운다.
 */
export function traceRun(times: readonly (number | null)[], expected: readonly number[]): BusRun | null {
  const trusted = longestConsistent(times, expected);
  if (trusted.length < times.length * MIN_TRUSTED) return null;

  const filled = expected.map((_, i) => {
    const after = trusted.findIndex((k) => k >= i);
    const right = trusted[after] ?? trusted.at(-1)!;
    const left = after > 0 ? trusted[after - 1] : right;
    if (after <= 0 || right === i) return times[right]! + (expected[i] - expected[right]);
    const share = (expected[i] - expected[left]) / (expected[right] - expected[left] || 1);
    return times[left]! + share * (times[right]! - times[left]!);
  });
  const start = Math.round(filled[0]);
  let latest = 0;
  const minutes = filled.map((time) => (latest = Math.max(latest, Math.round(time) - start)));
  return { start, minutes };
}

/** 추정보다 두 배 넘게 빠르거나 느리지 않은 시각들의 가장 긴 줄. 정류장 순번을 돌려준다. */
function longestConsistent(times: readonly (number | null)[], expected: readonly number[]): number[] {
  const length = times.map(() => 1);
  const previous = times.map(() => -1);
  let best = -1;
  for (let i = 0; i < times.length; i++) {
    if (times[i] === null) continue;
    for (let j = 0; j < i; j++) {
      if (times[j] === null || length[j] + 1 <= length[i]) continue;
      const took = times[i]! - times[j]!;
      const guess = expected[i] - expected[j];
      if (took >= guess * 0.4 - 1 && took <= guess * 2.5 + 3) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
    if (best < 0 || length[i] > length[best]) best = i;
  }
  const chain: number[] = [];
  for (let i = best; i >= 0; i = previous[i]) chain.unshift(i);
  return chain;
}
