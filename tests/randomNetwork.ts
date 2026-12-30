import { toDeltas, type FrequencyPattern, type StopsFile, type TimetableFile } from "../src/network/format.ts";
import type { Point } from "../src/network/geo.ts";
import { buildNetwork, type Network } from "../src/network/network.ts";

/** 같은 씨앗이면 늘 같은 수열이 나오는 난수(mulberry32) */
export function createRandom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const integer = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { next, integer };
}

type Random = ReturnType<typeof createRandom>;

/** 가로세로 6km에 정류장을 뿌리고 노선 몇 개를 아무렇게나 잇는다. */
export const createRandomNetwork = (random: Random, sizes?: [number, number]): Network =>
  buildNetwork(...createRandomFiles(random, sizes));

export function createRandomFiles(random: Random, [fewest, most] = [3, 9]): [StopsFile, TimetableFile] {
  const count = random.integer(12, 26);
  const stops: StopsFile = {
    collectedOn: {},
    stationLines: Array.from({ length: random.integer(0, 6) }, () => "1호선"),
    depths: [],
    district: [],
    districts: [],
    names: Array.from({ length: count }, (_, i) => `정류장 ${i}`),
    lat: toDeltas(Array.from({ length: count }, () => random.integer(3_747_300, 3_752_700))),
    lon: toDeltas(Array.from({ length: count }, () => random.integer(12_696_600, 12_703_400)))
  };

  const lineCount = random.integer(fewest, most);
  const timetable: TimetableFile = {
    lines: Array.from({ length: lineCount }, (_, i) => ({ name: `${i}번`, kind: random.next() < 0.5 ? "지하철" : "간선" })),
    timetables: [],
    frequencies: []
  };
  for (let line = 0; line < lineCount; line++) {
    const route = shuffle(random, count).slice(0, random.integer(2, 8));
    const hops = [0, ...route.slice(1).map(() => random.integer(0, 9))];
    if (random.next() < 0.5) {
      const trips = createTrips(random, hops);
      timetable.timetables.push({ line, stops: toDeltas(route), trips, numbers: trips.map(() => 1) });
    } else {
      timetable.frequencies.push(createFrequency(random, line, route, hops));
    }
  }
  return [stops, timetable];
}

function createTrips(random: Random, hops: number[]): number[][] {
  let start = random.integer(1260, 1300);
  return Array.from({ length: random.integer(1, 8) }, () => {
    start += random.integer(0, 25);
    return [start, ...hops.slice(1)];
  });
}

function createFrequency(random: Random, line: number, route: number[], hops: number[]): FrequencyPattern {
  const first = random.integer(1200, 1300);
  return {
    line,
    stops: toDeltas(route),
    minutes: hops,
    first,
    last: first + random.integer(0, 180),
    every: random.integer(0, 3) * 10,
    estimated: [undefined, undefined, undefined, "거리", "공개"][random.integer(0, 4)] as FrequencyPattern["estimated"]
  };
}

function shuffle(random: Random, count: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = random.integer(0, i);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export function randomPoint(random: Random): Point {
  return { x: random.integer(-3000, 3000), y: random.integer(-3000, 3000) };
}
