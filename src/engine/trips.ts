import type { Patterns } from "../network/network.ts";

/*
 * 묶음 안의 차 한 대는 수 하나로 가리킨다. 클수록 늦은 차다.
 * 시각표가 있으면 몇 번째 차인지, 배차간격만 알면 첫 정류장을 떠나는 시각이다.
 *
 * 배차간격만 아는 버스는 막차 시각만 정확하다. 막차가 아니면 언제 올지 모르므로,
 * 눈앞에서 한 대를 놓치고 다음 차를 끝까지 기다린 경우로 센다.
 */
export const NO_TRIP = -1;

/** 차가 조금 일찍 오거나 앞차가 조금 늦을 수 있으니 2분 먼저 나가 있는다. */
const BOARDING_MARGIN = 120;

/** position에 deadline까지 내려 주는 가장 늦은 차 */
export function latestTrip(patterns: Patterns, pattern: number, position: number, deadline: number): number {
  if (hasTimetable(patterns, pattern)) {
    return countTrips(patterns, pattern, (trip) => timetableTime(patterns, pattern, trip, position) <= deadline) - 1;
  }
  const start = deadline - patterns.alightAfter[patterns.start[pattern] + position];
  if (start >= patterns.last[pattern]) return patterns.last[pattern];
  const ready = start - patterns.every[pattern];
  return patterns.every[pattern] > 0 && ready >= patterns.first[pattern] ? ready : NO_TRIP;
}

/** time에 position에 서 있으면 타게 되는 차 */
export function nextTrip(patterns: Patterns, pattern: number, position: number, time: number): number {
  const boardable = time + BOARDING_MARGIN;
  if (hasTimetable(patterns, pattern)) {
    const missed = countTrips(patterns, pattern, (trip) => timetableTime(patterns, pattern, trip, position) < boardable);
    return missed < patterns.trips[pattern] ? missed : NO_TRIP;
  }
  const ready = boardable - patterns.boardAfter[patterns.start[pattern] + position];
  if (ready > patterns.last[pattern]) return NO_TRIP;
  const waitsForLast = ready + patterns.every[pattern] >= patterns.last[pattern] || patterns.every[pattern] === 0;
  return waitsForLast ? patterns.last[pattern] : Math.max(ready, patterns.first[pattern]);
}

export function lastTrip(patterns: Patterns, pattern: number): number {
  return hasTimetable(patterns, pattern) ? patterns.trips[pattern] - 1 : patterns.last[pattern];
}

/** 이 차가 position을 떠나는 시각 */
export function departure(patterns: Patterns, pattern: number, trip: number, position: number): number {
  if (hasTimetable(patterns, pattern)) return timetableTime(patterns, pattern, trip, position);
  return trip + patterns.boardAfter[patterns.start[pattern] + position];
}

/** 이 차를 타려면 position에 나와 있어야 하는 시각 */
export function readyTime(patterns: Patterns, pattern: number, trip: number, position: number): number {
  return departure(patterns, pattern, trip, position) - BOARDING_MARGIN;
}

/** 이 차가 position에 닿는 시각 */
export function arrival(patterns: Patterns, pattern: number, trip: number, position: number): number {
  if (hasTimetable(patterns, pattern)) return timetableTime(patterns, pattern, trip, position);
  const wait = trip === patterns.last[pattern] ? 0 : patterns.every[pattern];
  return trip + wait + patterns.alightAfter[patterns.start[pattern] + position];
}

export const hasTimetable = (patterns: Patterns, pattern: number) => patterns.trips[pattern] > 0;

function timetableTime(patterns: Patterns, pattern: number, trip: number, position: number): number {
  const length = patterns.start[pattern + 1] - patterns.start[pattern];
  return patterns.times[patterns.timesAt[pattern] + trip * length + position];
}

/** 첫차부터 조건을 만족하는 차의 수. 조건은 어느 차부터 뒤로는 계속 거짓이어야 한다. */
function countTrips(patterns: Patterns, pattern: number, matches: (trip: number) => boolean): number {
  let low = 0;
  let high = patterns.trips[pattern];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (matches(middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}
