import type { DayType, FrequencyPattern, LineKind } from "../../src/network/format.ts";
import type { LatLon } from "../../src/network/geo.ts";

export interface Stop extends LatLon {
  id: string;
  name: string;
  /** 지하철역이면 노선. 환승역은 노선마다 따로 있다. */
  line?: string;
}

interface Pattern {
  line: string;
  kind: LineKind;
  /** 지역 글자를 붙인 공식 노선 번호. 형식은 src/network/format.ts의 Line에 있다. */
  route?: string;
  days: readonly DayType[];
  stops: string[];
}

/** 배차간격만 알려진 노선 */
export interface FrequencySchedule extends Pattern {
  /** 첫 정류장부터 걸린 시간(분) */
  minutes: number[];
  first: number;
  last: number;
  every: number;
  /** 막차를 늦추는 밤에만 다닌다. */
  isLate?: true;
  turn?: number;
  /** 정류장마다 공식 노선에서 몇 번째인지 */
  orders?: number[];
  estimated?: FrequencyPattern["estimated"];
}

/** 열차마다 역별 시각이 있는 노선 */
export interface TrainSchedule extends Pattern {
  trips: number[][];
  /** 열차번호 */
  numbers: number[];
}

/** 원본 하나를 읽은 결과 */
export interface Schedule {
  stops: Stop[];
  frequencies: FrequencySchedule[];
  trains: TrainSchedule[];
}
