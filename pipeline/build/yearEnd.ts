import type { SeoulBusRoute } from "../collect/seoulBus.ts";
import { parseLast } from "./clock.ts";
import { keepStops } from "./passThrough.ts";
import type { FrequencySchedule } from "./schedule.ts";

/**
 * 서울시는 2026년 12월 17~31일에 시내버스 막차를 새벽 1시까지 늦추고(일요일·공휴일 제외) 심야버스를 늘린다.
 * 이때 받은 노선 정보에는 늦춘 막차와 줄인 배차가 적혀 있다. 12월 28일 월요일에 받은 정류장 시각은 늦추지 않은 일요일 밤 것이다.
 * https://www.seoul.go.kr/news/news_report.do?nttNo=471854&srchCtgry=467
 */
const PERIOD = { from: "20261217", to: "20261231" };

/** 막차를 늦춘 시내버스. 2026-07-13에 받은 자료보다 막차가 늦어진 노선이고, 모두 서울시가 발표한 열한 곳 가운데 하나를 지난다. */
const LATE_LINES = new Set(
  (
    "101 103 104 105 140 144 145 146 147 163 240 260 261 262 270 271 273 340 370 401 440 441 461 463 470 501 503 507 " +
    "602 603 604 605 640 641 650 660 661 701 708 721 740 753 761 2016 2222 2227 3217 3220 3412 4212 4312 5012 " +
    "5615 5616 5618 5623 5625 5626 5712 5713 5714 6512 6514 6515 6623 6628 6629 6631 6637 6712 6713 6716 " +
    "7011 7016 7212 7611 7612 7613 7711 7713 7737 9404 9408"
  ).split(" ")
);

/** 심야버스의 평소 배차(분). 2026-07-13에 받은 값이다. */
const USUAL_EVERY = new Map(
  Object.entries({
    N13: 25,
    N15: 20,
    N16: 25,
    N26: 23,
    N30: 40,
    N31: 38,
    N37: 30,
    N51: 37,
    N61: 20,
    N62: 20,
    N64: 33,
    N72: 28,
    N73: 35,
    N75: 28
  })
);

function isYearEnd({ firstBusTm }: SeoulBusRoute): boolean {
  const day = firstBusTm.slice(0, 8);
  return PERIOD.from <= day && day <= PERIOD.to;
}

/** 평소의 배차간격(분) */
export function usualEvery(route: SeoulBusRoute): number {
  return (isYearEnd(route) && USUAL_EVERY.get(route.busRouteNm)) || Number(route.term);
}

/**
 * 막차를 늦추는 밤에 마지막으로 다니는 한 대. usual은 평소의 막차이고, 늦추지 않는 노선이면 null을 돌려준다.
 * 새벽 1시까지라는 것은 차고지로 돌아가는 방향에서 잰 시각이라, 회차한 뒤에 서는 정류장만 싣는다.
 * 자료를 받은 뒤로 남은 밤은 30일과 31일뿐이고 둘 다 평일이다.
 */
export function lateRun(route: SeoulBusRoute, usual: FrequencySchedule): FrequencySchedule | null {
  const last = isYearEnd(route) && LATE_LINES.has(route.busRouteNm) ? parseLast(route.lastBusTm.slice(8, 12)) : null;
  const { turn } = usual;
  if (last === null || turn === undefined) return null;
  const run = { ...usual, days: ["weekday"], first: last, last, every: 0, turn: undefined, isLate: true } as const;
  return keepStops(run, (i) => i > turn);
}
