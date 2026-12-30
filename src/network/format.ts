/**
 * src/data에 놓이는 파일의 형식. pipeline이 쓰고 브라우저가 읽는다.
 * 이어지는 수는 앞 값과의 차이로 적는다. 같은 숫자가 반복돼서 gzip을 거치면 훨씬 작아진다.
 */

export const dayTypes = ["weekday", "saturday", "holiday"] as const;
export type DayType = (typeof dayTypes)[number];

export type LineKind = "지하철" | "간선" | "지선" | "순환" | "광역" | "일반" | "마을" | "심야";

export interface Line {
  name: string;
  kind: LineKind;
  /** 실시간 위치를 물을 때 쓰는 공식 노선 번호. 맨 앞 글자가 지역이다(S 서울 · G 경기 · I 인천). 지하철에는 없다. */
  route?: string;
}

/** 시각은 모두 분. 자정을 넘기면 24:10 = 1450처럼 이어서 센다. */
export interface FrequencyPattern {
  line: number;
  stops: number[];
  /** 정류장 사이 소요시간 */
  minutes: number[];
  /** 첫 정류장을 떠나는 첫차와 막차 */
  first: number;
  last: number;
  /** 배차간격. 0이면 막차 한 번만 다닌다. */
  every: number;
  /** 회차 정류장의 순번. 없으면 끝까지 한 방향이다. */
  turn?: number;
  /** 첫 정류장이 공식 노선에서 몇 번째인지, 그리고 그 뒤로 서지 않고 지나가는 지점은 몇 번째인지 */
  order?: number[];
  /** 정류장별 시각이 어림인 노선. "거리"는 정류장 사이 거리로 추정했고, "공개"는 서울시가 공개한 시각이라 덜 빗나간다. */
  estimated?: "거리" | "공개";
  /** 서울시가 막차를 늦추는 밤에만 다니는 차 */
  isLate?: true;
}

export interface TimetablePattern {
  line: number;
  stops: number[];
  /** 열차마다 [첫 역 시각, 다음 역까지 분, 그다음 역까지 분, …] */
  trips: number[][];
  /** 열차번호. 앞 열차와의 차이로 적는다. */
  numbers: number[];
}

export interface TimetableFile {
  lines: Line[];
  frequencies: FrequencyPattern[];
  timetables: TimetablePattern[];
}

export interface StopsFile {
  /** 자료마다 받은 날 { "서울 버스": "2026-12-28" } */
  collectedOn: Record<string, string>;
  /** 지하철역마다의 노선. 정류장은 지하철역이 앞에, 버스 정류장이 뒤에 놓인다. */
  stationLines: string[];
  /** 지하철역마다 승강장이 땅에서 몇 m 아래인지. 고가역은 음수고, 모르면 null */
  depths: (number | null)[];
  /** 갈아타는 데 걸리는 시간을 잰 두 역과 그 시간(초). [역, 역, 초] */
  transfers?: [number, number, number][];
  /** 골목을 따라 재 보니 직선거리로 어림한 것보다 한참 도는, 걸어서 갈아타는 짝 */
  detours?: Detours;
  names: string[];
  /** 정류장마다 있는 시·군·구. districts에서의 순번이고, 모르면 -1 */
  district: number[];
  districts: string[];
  /** 위도·경도 × 100,000의 차이 */
  lat: number[];
  lon: number[];
}

export const COORDINATE_SCALE = 100_000;

export interface PlacesFile {
  /** 밤에 사람이 모이는 동네. 많이 모이는 순서 */
  areas: PlaceFile[];
  /** 시·군·구 */
  districts: PlaceFile[];
  /** 분당, 판교처럼 여러 동을 묶어 부르는 이름 */
  suburbs: PlaceFile[];
  /** 동, 읍·면, 경리단길 같은 거리 */
  neighborhoods: PlaceFile[];
}

export interface PlaceFile {
  name: string;
  lat: number;
  lon: number;
  /** 어느 시·군·구에 있는지. 시·군·구 자신이면 비어 있다. */
  district: string;
}

/** 지도 바탕에 긋는 선. 줄마다 [x, y, 다음 점까지의 dx, dy, …]이고 단위는 미터다. */
export interface BasemapFile {
  sea: number[][];
  rivers: number[][];
  railways: number[][];
}

/** 신호가 언제 바뀌는지 알려 주는 서울 교차로. [번호, x, y] */
export type CrossroadsFile = [number, number, number][];

export function toDeltas(values: readonly number[]): number[] {
  return values.map((value, i) => (i === 0 ? value : value - values[i - 1]));
}

export function fromDeltas(deltas: readonly number[]): number[] {
  let sum = 0;
  return deltas.map((delta) => (sum += delta));
}

/** fromDeltas와 같은 값에 scale을 곱해 target의 at 자리부터 바로 채운다. */
export function fillFromDeltas(target: Int32Array, at: number, deltas: readonly number[], scale = 1): void {
  let sum = 0;
  for (let i = 0; i < deltas.length; i++) target[at + i] = (sum += deltas[i]) * scale;
}

/** 짝마다의 두 정류장과 걷는 시간(분). 0이면 이어진 길이 없다. */
export interface Detours {
  /** 앞 짝과의 차이 */
  from: number[];
  /** from과의 차이 */
  to: number[];
  minutes: number[];
}

/** pairs는 [정류장, 정류장, 걷는 시간(초)]이고 첫 정류장 순서로 놓여 있다. */
export function packDetours(pairs: readonly [number, number, number][]): Detours {
  return {
    from: toDeltas(pairs.map(([from]) => from)),
    to: pairs.map(([from, to]) => to - from),
    minutes: pairs.map(([, , seconds]) => (seconds === Infinity ? 0 : Math.ceil(seconds / 60)))
  };
}

export function unpackDetours({ from, to, minutes }: Detours): [number, number, number][] {
  return fromDeltas(from).map((stop, i) => [stop, stop + to[i], minutes[i] === 0 ? Infinity : minutes[i] * 60]);
}

/** 정류장마다의 공식 순번. 거의 하나씩 늘어나므로 처음 것과 건너뛴 것만 적는다. */
export function packOrder(orders: readonly number[]): number[] {
  const known = new Set(orders);
  const skipped = [];
  for (let order = orders[0]; order < orders.at(-1)!; order++) if (!known.has(order)) skipped.push(order);
  return [orders[0], ...skipped];
}

export function unpackOrder([first, ...skipped]: readonly number[], count: number): number[] {
  const orders: number[] = [];
  for (let order = first; orders.length < count; order++) if (!skipped.includes(order)) orders.push(order);
  return orders;
}
