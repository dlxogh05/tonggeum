import type { FrequencySchedule, Stop } from "./schedule.ts";

/**
 * 서지 않고 지나가는 지점. 세 지역 모두 다리, 나들목, 차고지 앞을 정류장 사이에 끼워 넣고 이름으로만 구분한다.
 * "홍대입구역(가상)"처럼 역 이름이 붙은 것도 버스가 지나갈 뿐이라 탈 수도 내릴 수도 없다.
 */
const PASSES_THROUGH = /\((가상|경유|미정차|미경유)\)/;

/** 서지 않는 지점을 뺀 운행. 서는 곳이 둘도 안 되면 null. */
export function keepServed(pattern: FrequencySchedule, stops: readonly Stop[]): FrequencySchedule | null {
  const passed = new Set(stops.filter(({ name }) => PASSES_THROUGH.test(name)).map(({ id }) => id));
  return keepStops(pattern, (i) => !passed.has(pattern.stops[i]));
}

/** 순번이 조건에 맞는 정류장만 남긴 운행. 남은 정류장의 시각과 순번은 그대로다. 남는 곳이 둘도 안 되면 null. */
export function keepStops(pattern: FrequencySchedule, isKept: (position: number) => boolean): FrequencySchedule | null {
  const served = pattern.stops.map((_, i) => i).filter(isKept);
  if (served.length < 2) return null;
  return {
    ...pattern,
    stops: served.map((i) => pattern.stops[i]),
    minutes: served.map((i) => pattern.minutes[i]),
    orders: pattern.orders && served.map((i) => pattern.orders![i]),
    turn: pattern.turn && served.findLastIndex((i) => i <= pattern.turn!)
  };
}
