import {
  COORDINATE_SCALE,
  fillFromDeltas,
  unpackDetours,
  unpackOrder,
  type Line,
  type StopsFile,
  type TimetableFile
} from "./format.ts";
import { distance, toPlane, type Point } from "./geo.ts";
import { StopGrid } from "./stopGrid.ts";

/**
 * 탐색에 쓰는 노선망. 정류장과 묶음은 번호로만 가리킨다.
 * 시각은 모두 초이고, 자정을 넘기면 24:10 = 87,000처럼 이어서 센다.
 */
export interface Network extends Stops {
  lines: Line[];
  patterns: Patterns;
  visits: Visits;
  walks: Walks;
  /** 한 번에 이보다 오래(초) 걷는 길은 찾지 않는다. */
  maxWalk: number;
}

export interface Stops {
  count: number;
  /** 지하철역마다의 노선. 앞에서부터 이 길이만큼이 지하철역이고 나머지는 버스 정류장이다. */
  stationLines: string[];
  /** 지하철역마다 승강장이 땅에서 몇 m 아래인지. 고가역은 음수고, 모르면 null */
  depths: readonly (number | null)[];
  names: string[];
  /** 정류장이 있는 시·군·구 */
  districtOf(stop: number): string;
  x: Float32Array;
  y: Float32Array;
  grid: StopGrid;
  /** 골목을 따라 잰 길. 재지 않은 곳은 직선거리로 어림한다. */
  strolls?: Strolls;
}

/** 골목을 따라 걷는 거리와 도중에 기다릴 신호등의 수 */
export interface Stroll {
  meters: number;
  signals: number;
}

/** 잰 곳(spotKey)에서 정류장이나 다른 곳까지. 이어진 길이 없으면 null */
export type Strolls = ReadonlyMap<string, ReadonlyMap<number | string, Stroll | null>>;

export const spotKey = ({ x, y }: Point) => `${x},${y}`;

/** 같은 정류장을 같은 순서로 지나는 차들의 묶음 */
export interface Patterns {
  count: number;
  line: Uint16Array;
  /** p번 묶음이 지나는 곳은 stops[start[p]]부터 stops[start[p + 1] - 1]까지다. */
  start: Int32Array;
  stops: Int32Array;
  /** 회차 정류장의 순번. 한 방향으로만 가면 마지막 순번 */
  turn: Int16Array;
  /** 정류장마다 공식 노선에서 몇 번째인지. 지하철은 모두 0이다. */
  order: Int16Array;

  /** 시각표가 있는 묶음의 차 수. 0이면 배차간격만 아는 묶음이다. */
  trips: Int32Array;
  /** times에서 이 묶음의 첫차가 시작하는 자리. 차는 떠나는 순서대로 놓여 있다. */
  timesAt: Int32Array;
  times: Int32Array;
  /** 열차번호. 이 묶음의 첫차는 numbers[numbersAt[p]]이다. */
  numbersAt: Int32Array;
  numbers: Int32Array;

  /** 배차간격만 아는 묶음이 첫 정류장을 떠나는 첫차·막차 시각과 간격 */
  first: Int32Array;
  last: Int32Array;
  every: Int32Array;
  /** 자료에 적힌 배차간격. every는 여기에 막차만큼 늦을 수 있는 것까지 셌다. */
  interval: Int32Array;
  /** 막차와 첫차가 적힌 시각보다 늦게 닿을 수 있는 시간 */
  lag: Int32Array;
  /** 첫 정류장부터 걸리는 시간. 공개됐거나 어림한 그대로다. */
  after: Int32Array;
  /** 위와 같지만 어림인 노선이면 탈 때는 이르게, 내릴 때는 늦게 잡혀 있다. */
  boardAfter: Int32Array;
  alightAfter: Int32Array;
  estimated: Uint8Array;
  /** 첫 정류장이 떠나고 이만큼 뒤에 차가 온다고 보고 탄다. 막차를 셈할 때는 boardAfter, 평소에는 after와 같다. */
  comesAfter: Int32Array;
  /** 차가 오기 이만큼(초) 전에 나가 있는다. */
  margin: number;
}

/** 차가 조금 일찍 오거나 앞차가 조금 늦을 수 있으니 2분 먼저 나가 있는다. */
export const BOARDING_MARGIN = 120;

/** 정류장마다 지나는 묶음과 그 안에서의 순번 */
export interface Visits {
  start: Int32Array;
  pattern: Int32Array;
  position: Int16Array;
}

/** 정류장마다 걸어서 갈아탈 수 있는 이웃과 걸리는 시간 */
export interface Walks {
  start: Int32Array;
  to: Int32Array;
  /** 막차를 놓치지 않게 넉넉히 잡은 시간 */
  seconds: Int32Array;
  /** 평소에 걸리는 시간 */
  usual: Int32Array;
}

/**
 * 정류장별 시각이 없는 버스는 거리로 추정한다. 탈 때는 추정보다 일찍 오고 내릴 때는 늦게 닿는다고 봐서,
 * 추정이 빗나가도 막차를 놓치지 않게 한다. 배율의 근거는 docs/data.md에 있다.
 */
const EARLIEST = 0.6;
const LATEST = 1.25;
/** 정류장별 막차 시각을 서울시가 공개한 버스는 멀리 가도 이만큼만 이르거나 늦는 것으로 본다. */
const PUBLISHED_EARLY_SECONDS = 10 * 60;
const PUBLISHED_LATE_SECONDS = 5 * 60;

/** 버스 막차는 적힌 시각보다 늦게 오곤 한다. 타는 데는 괜찮지만 갈아탈 차를 놓칠 수 있어서, 내리는 시각에 더한다. */
const BUS_LAG_SECONDS = 10 * 60;

/** 걷는 빠르기(m/s). 시속 4.4km다. */
export const WALKING_SPEED = 1.35 / 1.1;
/** 골목을 따라 재지 않은 길은 직선보다 이만큼 길다고 본다. */
export const DETOUR = 1.35;
/**
 * 신호등 하나에서 기다리는 시간. 보행신호는 2분 남짓에 한 번 30초쯤 켜지므로 아무 때나 닿으면 평균 35초쯤 기다린다.
 * 켜져 있을 때 맞춰 뛰기도 해서 조금 줄여 잡는다.
 */
export const SIGNAL_WAIT = 30;
/** 땅에서 승강장까지 1m 오르내리는 데 드는 시간. 에스컬레이터는 1초에 0.5m씩 비스듬히(30도) 움직인다. */
const SECONDS_PER_DEPTH_METER = 4;
/** 출구에서 개찰구를 지나 승강장까지, 오르내리는 것 말고 걷는 시간 */
const CONCOURSE_SECONDS = 60;
/** 깊이를 모르는 역은 이만큼으로 본다. 깊이를 아는 역 289곳의 가운데값은 17m다. */
const USUAL_DEPTH = 15;
/** 역 안에서 갈아탈 때 막차를 놓치지 않게 더 잡는 시간. 공개된 환승 소요시간보다 넉넉하다(docs/data.md). */
const TRANSFER_SPARE_SECONDS = 240;
/** 환승 소요시간이 공개되지 않은 역에서 평소에 갈아타는 시간. 공개된 104곳의 가운데값은 92초, 넷에 셋은 165초 안이다. */
const USUAL_TRANSFER_SECONDS = 120;
/** 평소에는 문이 닫히기 이만큼 전에만 승강장에 있으면 탄다고 본다. */
const USUAL_MARGIN = 30;
/** 갈아타려고 걷는 가장 먼 직선거리 */
export const TRANSFER_METERS = 400;
/** 이름이 같은 지하철역끼리는 이만큼까지 걷는다. 서울역 경의중앙선과 공항철도는 435m 떨어져 있다. */
const SAME_STATION_METERS = 500;

/** 평소의 노선망. isLateNight이면 막차를 늦추는 밤에만 다니는 차도 넣는다. */
export function buildNetwork(stopsFile: StopsFile, timetable: TimetableFile, isLateNight = false): Network {
  const stops = readStops(stopsFile);
  const frequencies = timetable.frequencies.filter(({ isLate }) => isLateNight || !isLate);
  const patterns = readPatterns({ ...timetable, frequencies });
  return {
    ...stops,
    lines: timetable.lines,
    patterns,
    visits: indexVisits(patterns, stops.count),
    walks: findTransfers(stops, stopsFile),
    maxWalk: Infinity
  };
}

/**
 * 평소에 걸리는 대로 셈하는 노선망. 배차간격은 절반만 기다리고, 버스는 어림한 시각에 온다고 본다.
 * 막차는 이것으로 셈하지 않는다. 둘에 하나는 이보다 오래 걸린다.
 */
export function usualNetwork(network: Network): Network {
  const { patterns, walks } = network;
  return {
    ...network,
    patterns: {
      ...patterns,
      every: patterns.interval.map((interval) => interval / 2),
      lag: new Int32Array(patterns.count),
      comesAfter: patterns.after,
      alightAfter: patterns.after,
      margin: USUAL_MARGIN
    },
    walks: { ...walks, seconds: walks.usual }
  };
}

/** 한 노선을 타지 않는 노선망 */
export function withoutLine(network: Network, line: number): Network {
  const { patterns } = network;
  const isOut = (_: number, pattern: number) => patterns.line[pattern] === line;
  return {
    ...network,
    patterns: {
      ...patterns,
      trips: patterns.trips.map((trips, pattern) => (isOut(trips, pattern) ? 0 : trips)),
      // 막차가 까마득한 옛날에 떠난 것으로 둔다.
      last: patterns.last.map((last, pattern) => (isOut(last, pattern) ? -0x7fffffff : last))
    }
  };
}

/** 한 번에 maxWalk초까지만 걷는 노선망 */
export function limitWalks(network: Network, maxWalk: number): Network {
  const { walks, count } = network;
  const start = new Int32Array(count + 1);
  const to = new Int32Array(walks.to.length);
  const seconds = new Int32Array(walks.to.length);
  const usual = new Int32Array(walks.to.length);
  let kept = 0;
  for (let stop = 0; stop < count; stop++) {
    for (let w = walks.start[stop]; w < walks.start[stop + 1]; w++) {
      if (walks.seconds[w] > maxWalk) continue;
      to[kept] = walks.to[w];
      usual[kept] = walks.usual[w];
      seconds[kept++] = walks.seconds[w];
    }
    start[stop + 1] = kept;
  }
  const kepts = { to: to.slice(0, kept), seconds: seconds.slice(0, kept), usual: usual.slice(0, kept) };
  return { ...network, walks: { start, ...kepts }, maxWalk };
}

/** 이어진 길이 있고 걷기 한도도 넘지 않는지 */
export function canWalk(network: Network, from: number | Point, to: number | Point): boolean {
  const seconds = walkSeconds(network, from, to);
  return seconds < Infinity && seconds <= network.maxWalk;
}

/** 직선으로 meters 안에 있는, 걸어갈 수 있는 정류장 */
export function stopsNear(network: Network, spot: Point, meters: number): number[] {
  return network.grid.within(spot, meters).filter((stop) => canWalk(network, spot, stop));
}

export function readStops({ stationLines, depths, names, district, districts, lat, lon }: StopsFile): Stops {
  const x = new Float32Array(names.length);
  const y = new Float32Array(names.length);
  let north = 0;
  let east = 0;
  for (let stop = 0; stop < names.length; stop++) {
    north += lat[stop];
    east += lon[stop];
    const point = toPlane({ lat: north / COORDINATE_SCALE, lon: east / COORDINATE_SCALE });
    x[stop] = point.x;
    y[stop] = point.y;
  }
  return {
    count: names.length,
    stationLines,
    depths,
    names,
    districtOf: (stop) => districts[district[stop]] ?? "",
    x,
    y,
    grid: new StopGrid(x, y)
  };
}

function readPatterns({ lines, timetables, frequencies }: TimetableFile): Patterns {
  const count = timetables.length + frequencies.length;
  const visitCount = [...timetables, ...frequencies].reduce((sum, { stops }) => sum + stops.length, 0);
  const callCount = timetables.reduce((sum, { stops, trips }) => sum + stops.length * trips.length, 0);
  const tripCount = timetables.reduce((sum, { trips }) => sum + trips.length, 0);
  const patterns: Patterns = {
    count,
    line: new Uint16Array(count),
    start: new Int32Array(count + 1),
    stops: new Int32Array(visitCount),
    turn: new Int16Array(count),
    order: new Int16Array(visitCount),
    trips: new Int32Array(count),
    timesAt: new Int32Array(count),
    times: new Int32Array(callCount),
    numbersAt: new Int32Array(count),
    numbers: new Int32Array(tripCount),
    first: new Int32Array(count),
    last: new Int32Array(count),
    every: new Int32Array(count),
    interval: new Int32Array(count),
    lag: new Int32Array(count),
    after: new Int32Array(visitCount),
    boardAfter: new Int32Array(visitCount),
    alightAfter: new Int32Array(visitCount),
    estimated: new Uint8Array(count),
    comesAfter: new Int32Array(0),
    margin: BOARDING_MARGIN
  };
  patterns.comesAfter = patterns.boardAfter;

  [...timetables, ...frequencies].forEach(({ line, stops }, p) => {
    patterns.line[p] = line;
    fillFromDeltas(patterns.stops, patterns.start[p], stops);
    patterns.start[p + 1] = patterns.start[p] + stops.length;
    patterns.turn[p] = stops.length - 1;
  });

  let call = 0;
  let train = 0;
  timetables.forEach(({ trips, numbers }, p) => {
    patterns.trips[p] = trips.length;
    patterns.timesAt[p] = call;
    patterns.numbersAt[p] = train;
    fillFromDeltas(patterns.numbers, train, numbers);
    train += numbers.length;
    for (const trip of trips) {
      fillFromDeltas(patterns.times, call, trip, 60);
      call += trip.length;
    }
  });

  frequencies.forEach(({ line, minutes, first, last, every, turn, order, estimated }, i) => {
    const p = timetables.length + i;
    patterns.first[p] = first * 60;
    patterns.last[p] = last * 60;
    patterns.lag[p] = lines[line].kind === "지하철" ? 0 : BUS_LAG_SECONDS;
    patterns.interval[p] = every * 60;
    // 자주 다니는 버스도 막차만큼은 늦을 수 있다.
    patterns.every[p] = every && Math.max(every * 60, patterns.lag[p]);
    patterns.estimated[p] = estimated ? 1 : 0;
    if (turn) patterns.turn[p] = turn;
    if (order) patterns.order.set(unpackOrder(order, minutes.length), patterns.start[p]);
    fillFromDeltas(patterns.after, patterns.start[p], minutes, 60);
    fillFromDeltas(patterns.boardAfter, patterns.start[p], minutes, 60 * (estimated ? EARLIEST : 1));
    fillFromDeltas(patterns.alightAfter, patterns.start[p], minutes, 60 * (estimated ? LATEST : 1));
    if (estimated === "공개") capMargins(patterns, patterns.start[p], minutes);
  });
  return patterns;
}

function capMargins({ boardAfter, alightAfter }: Patterns, start: number, minutes: readonly number[]): void {
  let seconds = 0;
  for (let i = 0; i < minutes.length; i++) {
    seconds += minutes[i] * 60;
    boardAfter[start + i] = Math.max(boardAfter[start + i], seconds - PUBLISHED_EARLY_SECONDS);
    alightAfter[start + i] = Math.min(alightAfter[start + i], seconds + PUBLISHED_LATE_SECONDS);
  }
}

function indexVisits({ count, start, stops }: Patterns, stopCount: number): Visits {
  const visits: Visits = {
    start: new Int32Array(stopCount + 1),
    pattern: new Int32Array(stops.length),
    position: new Int16Array(stops.length)
  };
  for (let i = 0; i < stops.length; i++) visits.start[stops[i] + 1]++;
  for (let stop = 0; stop < stopCount; stop++) visits.start[stop + 1] += visits.start[stop];

  const next = visits.start.slice();
  for (let p = 0; p < count; p++) {
    for (let i = start[p]; i < start[p + 1]; i++) {
      const slot = next[stops[i]]++;
      visits.pattern[slot] = p;
      visits.position[slot] = i - start[p];
    }
  }
  return visits;
}

function findTransfers(stops: Stops, { transfers = [], detours }: StopsFile): Walks {
  const { count, x, y, grid, names, stationLines } = stops;
  const isBothStations = (a: number, b: number) => Math.max(a, b) < stationLines.length;
  const isSameStation = (a: number, b: number) => isBothStations(a, b) && names[a] === names[b];
  const measured = bothWays(transfers, count);
  const longer = bothWays(detours ? unpackDetours(detours) : [], count);
  const start = new Int32Array(count + 1);
  // 정류장마다 이웃이 열 곳쯤 된다. 모자라면 두 배로 늘린다.
  let to = new Int32Array(count * 10);
  let seconds = new Int32Array(count * 10);
  let usual = new Int32Array(count * 10);
  let found = 0;
  for (let stop = 0; stop < count; stop++) {
    const reach = stop < stationLines.length ? SAME_STATION_METERS : TRANSFER_METERS;
    grid.forEachWithin(x[stop], y[stop], reach, (neighbor, meters) => {
      if (neighbor === stop || (meters > TRANSFER_METERS && !isSameStation(stop, neighbor))) return;
      const stroll = longer.get(stop * count + neighbor) ?? strollSeconds(guess(meters));
      if (stroll === Infinity) return;
      if (found === to.length) {
        to = widen(to);
        seconds = widen(seconds);
        usual = widen(usual);
      }
      to[found] = neighbor;
      if (isBothStations(stop, neighbor)) {
        usual[found] = measured.get(stop * count + neighbor) ?? Math.max(stroll, USUAL_TRANSFER_SECONDS);
        seconds[found] = Math.max(stroll + TRANSFER_SPARE_SECONDS, usual[found]);
      } else {
        usual[found] = stroll + accessSeconds(stops, stop) + accessSeconds(stops, neighbor);
        seconds[found] = usual[found];
      }
      found++;
    });
    start[stop + 1] = found;
  }
  return { start, to: to.slice(0, found), seconds: seconds.slice(0, found), usual: usual.slice(0, found) };
}

const bothWays = (pairs: readonly [number, number, number][], count: number) =>
  new Map(pairs.flatMap(([a, b, seconds]) => [[a * count + b, seconds] as const, [b * count + a, seconds] as const]));

function widen(numbers: Int32Array<ArrayBuffer>): Int32Array<ArrayBuffer> {
  const wider = new Int32Array(Math.max(numbers.length * 2, 16));
  wider.set(numbers);
  return wider;
}

/** 걷는 시간. 정류장은 번호로 받고, 지하철역이면 승강장까지 오르내리는 시간을 더한다. */
export function walkSeconds(stops: Stops, from: number | Point, to: number | Point): number {
  return strollSeconds(strollOf(stops, from, to)) + accessSeconds(stops, from) + accessSeconds(stops, to);
}

export const strollSeconds = ({ meters, signals }: Stroll) => Math.round(meters / WALKING_SPEED + signals * SIGNAL_WAIT);

/** 직선거리로 어림한 길 */
const guess = (straight: number): Stroll => ({ meters: straight * DETOUR, signals: 0 });
const NO_WAY: Stroll = { meters: Infinity, signals: 0 };

function strollOf(stops: Stops, from: number | Point, to: number | Point): Stroll {
  const measured = lookUp(stops.strolls, from, to) ?? lookUp(stops.strolls, to, from);
  return measured ?? guess(distance(pointOf(stops, from), pointOf(stops, to)));
}

function lookUp(strolls: Strolls | undefined, from: number | Point, to: number | Point): Stroll | undefined {
  if (!strolls || typeof from === "number") return undefined;
  const stroll = strolls.get(spotKey(from))?.get(typeof to === "number" ? to : spotKey(to));
  return stroll === null ? NO_WAY : stroll;
}

/** 실제로 걷게 될 거리 */
export function walkMeters(stops: Stops, from: number | Point, to: number | Point): number {
  return Math.round(strollOf(stops, from, to).meters);
}

/** 뛰어서 차를 잡으러 갈 때 걸리는 시간. pace는 1km에 몇 초인지 */
export function dashSeconds(stops: Stops, from: number | Point, to: number | Point, pace: number): number {
  const access = (accessSeconds(stops, from) + accessSeconds(stops, to)) / 2;
  const { meters, signals } = strollOf(stops, from, to);
  return Math.round((meters / 1000) * pace + signals * SIGNAL_WAIT + access);
}

export function pointOf({ x, y }: Stops, spot: number | Point): Point {
  return typeof spot === "number" ? { x: x[spot], y: y[spot] } : spot;
}

/** 땅에서 승강장까지 걸리는 시간. 버스 정류장이나 지도의 한 점이면 0 */
export function accessSeconds({ stationLines, depths }: Stops, spot: number | Point): number {
  if (typeof spot !== "number" || spot >= stationLines.length) return 0;
  return Math.round(CONCOURSE_SECONDS + Math.abs(depths[spot] ?? USUAL_DEPTH) * SECONDS_PER_DEPTH_METER);
}
