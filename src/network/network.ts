import {
  COORDINATE_SCALE,
  fromDeltas,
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
}

export interface Stops {
  count: number;
  /** 지하철역마다의 노선. 앞에서부터 이 길이만큼이 지하철역이고 나머지는 버스 정류장이다. */
  stationLines: string[];
  names: string[];
  /** 정류장이 있는 시·군·구 */
  districtOf(stop: number): string;
  x: Float32Array;
  y: Float32Array;
  grid: StopGrid;
}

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

  /** 배차간격만 아는 묶음이 첫 정류장을 떠나는 첫차·막차 시각과 간격 */
  first: Int32Array;
  last: Int32Array;
  every: Int32Array;
  /** 막차와 첫차가 적힌 시각보다 늦게 닿을 수 있는 시간 */
  lag: Int32Array;
  /** 첫 정류장부터 걸리는 시간. 추정한 노선이면 탈 때는 이르게, 내릴 때는 늦게 잡혀 있다. */
  boardAfter: Int32Array;
  alightAfter: Int32Array;
  estimated: Uint8Array;
}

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
  seconds: Int32Array;
}

/**
 * 정류장별 시각이 없는 버스는 거리로 추정한다. 탈 때는 추정보다 일찍 오고 내릴 때는 늦게 닿는다고 봐서,
 * 추정이 빗나가도 막차를 놓치지 않게 한다. 배율의 근거는 docs/data.md에 있다.
 */
const EARLIEST = 0.75;
const LATEST = 1.25;

/** 버스 막차는 적힌 시각보다 늦게 오곤 한다. 타는 데는 괜찮지만 갈아탈 차를 놓칠 수 있어서, 내리는 시각에 더한다. */
const BUS_LAG_SECONDS = 10 * 60;

/** 직선 1m를 걷는 데 드는 시간. 시속 4.4km로 걷고, 길은 직선보다 35% 길다고 본다. */
const WALK_SECONDS_PER_METER = 1.1;
const DETOUR = 1.35;
/** 지상에서 승강장까지 */
const STATION_ACCESS_SECONDS = 120;
/** 갈아타려고 걷는 가장 먼 직선거리 */
const TRANSFER_METERS = 400;

export function buildNetwork(stopsFile: StopsFile, timetable: TimetableFile): Network {
  const stops = readStops(stopsFile);
  const patterns = readPatterns(timetable);
  return {
    ...stops,
    lines: timetable.lines,
    patterns,
    visits: indexVisits(patterns, stops.count),
    walks: findTransfers(stops)
  };
}

export function readStops({ stationLines, names, district, districts, lat, lon }: StopsFile): Stops {
  const lats = fromDeltas(lat);
  const lons = fromDeltas(lon);
  const x = new Float32Array(names.length);
  const y = new Float32Array(names.length);
  for (let stop = 0; stop < names.length; stop++) {
    const point = toPlane({ lat: lats[stop] / COORDINATE_SCALE, lon: lons[stop] / COORDINATE_SCALE });
    x[stop] = point.x;
    y[stop] = point.y;
  }
  return {
    count: names.length,
    stationLines,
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
    first: new Int32Array(count),
    last: new Int32Array(count),
    every: new Int32Array(count),
    lag: new Int32Array(count),
    boardAfter: new Int32Array(visitCount),
    alightAfter: new Int32Array(visitCount),
    estimated: new Uint8Array(count)
  };

  [...timetables, ...frequencies].forEach(({ line, stops }, p) => {
    patterns.line[p] = line;
    patterns.stops.set(fromDeltas(stops), patterns.start[p]);
    patterns.start[p + 1] = patterns.start[p] + stops.length;
    patterns.turn[p] = stops.length - 1;
  });

  let call = 0;
  timetables.forEach(({ trips }, p) => {
    patterns.trips[p] = trips.length;
    patterns.timesAt[p] = call;
    for (const trip of trips) {
      for (const minute of fromDeltas(trip)) patterns.times[call++] = minute * 60;
    }
  });

  frequencies.forEach(({ line, minutes, first, last, every, turn, order, estimated }, i) => {
    const p = timetables.length + i;
    patterns.first[p] = first * 60;
    patterns.last[p] = last * 60;
    patterns.lag[p] = lines[line].kind === "지하철" ? 0 : BUS_LAG_SECONDS;
    // 자주 다니는 버스도 막차만큼은 늦을 수 있다.
    patterns.every[p] = every && Math.max(every * 60, patterns.lag[p]);
    patterns.estimated[p] = estimated ? 1 : 0;
    if (turn) patterns.turn[p] = turn;
    if (order) patterns.order.set(unpackOrder(order, minutes.length), patterns.start[p]);
    fromDeltas(minutes).forEach((minute, position) => {
      const visit = patterns.start[p] + position;
      patterns.boardAfter[visit] = minute * 60 * (estimated ? EARLIEST : 1);
      patterns.alightAfter[visit] = minute * 60 * (estimated ? LATEST : 1);
    });
  });
  return patterns;
}

function indexVisits({ count, start, stops }: Patterns, stopCount: number): Visits {
  const visits: Visits = {
    start: new Int32Array(stopCount + 1),
    pattern: new Int32Array(stops.length),
    position: new Int16Array(stops.length)
  };
  for (const stop of stops) visits.start[stop + 1]++;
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

function findTransfers(stops: Stops): Walks {
  const start = new Int32Array(stops.count + 1);
  const to: number[] = [];
  const seconds: number[] = [];
  for (let stop = 0; stop < stops.count; stop++) {
    for (const other of stops.grid.within(pointOf(stops, stop), TRANSFER_METERS)) {
      if (other === stop) continue;
      to.push(other);
      seconds.push(walkSeconds(stops, stop, other));
    }
    start[stop + 1] = to.length;
  }
  return { start, to: Int32Array.from(to), seconds: Int32Array.from(seconds) };
}

/** 걷는 시간. 정류장은 번호로 받고, 지하철역이면 승강장까지 오르내리는 시간을 더한다. */
export function walkSeconds(stops: Stops, from: number | Point, to: number | Point): number {
  const meters = distance(pointOf(stops, from), pointOf(stops, to));
  return Math.round(meters * WALK_SECONDS_PER_METER) + accessSeconds(stops, from) + accessSeconds(stops, to);
}

/** 실제로 걷게 될 거리 */
export function walkMeters(stops: Stops, from: number | Point, to: number | Point): number {
  return Math.round(distance(pointOf(stops, from), pointOf(stops, to)) * DETOUR);
}

/** 뛰어서 차를 잡으러 갈 때 걸리는 시간. pace는 1km에 몇 초인지 */
export function dashSeconds(stops: Stops, from: number | Point, to: number | Point, pace: number): number {
  const access = (accessSeconds(stops, from) + accessSeconds(stops, to)) / 2;
  return Math.round((walkMeters(stops, from, to) / 1000) * pace + access);
}

export function pointOf({ x, y }: Stops, spot: number | Point): Point {
  return typeof spot === "number" ? { x: x[spot], y: y[spot] } : spot;
}

function accessSeconds({ stationLines }: Stops, spot: number | Point): number {
  return typeof spot === "number" && spot < stationLines.length ? STATION_ACCESS_SECONDS : 0;
}
