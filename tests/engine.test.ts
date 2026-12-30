import { describe, expect, it } from "vitest";
import { curfewsAt, findCurfews, NEVER, type Curfews } from "../src/engine/curfew.ts";
import { findLastRoutes, findRoute, retime, toJourney, type Journey, type Ride } from "../src/engine/journey.ts";
import type { FrequencyPattern, TimetableFile } from "../src/network/format.ts";
import { buildNetwork, limitWalks, pointOf } from "../src/network/network.ts";
import { latestByBruteForce } from "./exhaustive.ts";
import { createRandom, createRandomNetwork, randomPoint } from "./randomNetwork.ts";

const DEADLINE = 26 * 3600;
const seeds = Array.from({ length: 300 }, (_, i) => i + 1);

const latestOf = ({ byRides }: Curfews) =>
  Array.from(byRides[0].leaveBy, (_, stop) => Math.max(...byRides.map(({ leaveBy }) => leaveBy[stop])));

describe("아무렇게나 만든 노선망 300개에서", () => {
  it("모든 길을 다 따라가 본 답과 막차 시각이 같다", () => {
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const home = randomPoint(random);
      const found = latestOf(findCurfews(network, home, DEADLINE));
      expect(found, `씨앗 ${seed}`).toEqual(latestByBruteForce(network, home, DEADLINE));
    }
  });

  it("걷기 한도를 두면 그보다 오래 걷는 길만 뺀 답과 같다", () => {
    const maxWalk = 7 * 60;
    let earlier = 0;
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const home = randomPoint(random);
      const place = randomPoint(random);
      const limited = limitWalks(network, maxWalk);
      const curfews = findCurfews(limited, home, DEADLINE);
      expect(latestOf(curfews), `씨앗 ${seed}`).toEqual(latestByBruteForce(limited, home, DEADLINE));
      const steps = findLastRoutes(limited, curfews, place).flatMap((route) => route.steps);
      expect(steps.every((step) => step.mode === "board" || step.seconds <= maxWalk), `씨앗 ${seed}`).toBe(true);
      const freely = findCurfews(network, home, DEADLINE).latest;
      earlier += curfews.latest.filter((time, stop) => time < freely[stop]).length;
    }
    expect(earlier).toBeGreaterThan(300);
  });

  it("막차 시각에 나서면 마감 전에 집에 닿고, 1초라도 늦으면 못 닿는다", () => {
    let checked = 0;
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      // 집을 역 이름으로 고르고 귀가 시각을 정해 두면, 내린 자리가 곧 집이라 마감에 딱 맞춰 닿기도 한다.
      const isStation = seed % 2 === 0;
      const home = isStation ? pointOf(network, random.integer(0, network.count - 1)) : randomPoint(random);
      const deadline = isStation ? 23 * 3600 : DEADLINE;
      const place = randomPoint(random);
      const curfews = findCurfews(network, home, deadline);
      curfewsAt(network, curfews, place).forEach((_, rides, byRides) => {
        const leave = Math.max(...byRides.slice(0, rides + 1));
        if (leave === NEVER) return;
        const limits = { maxRides: rides, curfews };
        const last = findRoute(network, place, home, leave, limits);
        expect(last?.arrive, `씨앗 ${seed}, ${rides}번 타기`).toBeLessThanOrEqual(deadline);
        expect(findRoute(network, place, home, leave + 1, limits), `씨앗 ${seed}, ${rides}번 타기`).toBeNull();
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(200);
  });

  it("경로의 시각이 앞뒤가 맞는다", () => {
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const home = randomPoint(random);
      const place = randomPoint(random);
      const route = findRoute(network, place, home, 22 * 3600);
      if (route) expectInOrder(toJourney(network, route), `씨앗 ${seed}`);
    }
  });

  it("첫 차가 실제로 오는 시각을 알면 내린 뒤를 다시 찾는다", () => {
    let found = 0;
    let missed = 0;
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random, [8, 14]);
      const home = randomPoint(random);
      const route = findRoute(network, randomPoint(random), home, 22 * 3600);
      const journey = route && toJourney(network, route);
      const first = journey?.legs.find((leg) => leg.mode === "ride");
      if (!first) continue;
      const comesAt = first.depart + (first.wait ?? 0);
      const [onTime, ...late] = [0, 10, 40, 90].map((minutes) => {
        const delay = minutes * 60;
        const seen = { depart: comesAt + delay, arrive: first.arrive + delay, towards: first.towards };
        return retime(network, journey!, home, seen);
      });
      expect(onTime!.arrive, `씨앗 ${seed}`).toBeLessThanOrEqual(journey!.arrive);
      // 한 번 갈아탈 차를 놓칠 만큼 늦었으면 더 늦어도 못 간다.
      const firstMiss = late.indexOf(null);
      if (firstMiss >= 0) expect(late.slice(firstMiss).every((each) => each === null), `씨앗 ${seed}`).toBe(true);
      for (const each of [onTime, ...late]) {
        if (each) expectInOrder(each, `씨앗 ${seed}`);
        each ? found++ : missed++;
      }
    }
    expect(found).toBeGreaterThan(200);
    expect(missed).toBeGreaterThan(30);
  });
});

const stops = {
  collectedOn: {},
  stationLines: [],
  depths: [],
  names: ["회사 앞", "집 앞"],
  district: [],
  districts: [],
  lat: [3_750_000, 5_000],
  lon: [12_700_000, 0]
};

it("정류장 시각이 어림이면 탈 때는 이르게, 내릴 때는 늦게 잡고, 공개된 시각이면 덜 그런다", () => {
  const minutesOf = (estimated: FrequencyPattern["estimated"]) => {
    const { patterns } = buildNetwork(stops, {
      lines: [{ name: "1", kind: "광역" }],
      timetables: [],
      frequencies: [{ line: 0, stops: [0, 1, -1], minutes: [0, 10, 90], first: 300, last: 1340, every: 10, estimated }]
    });
    return [patterns.boardAfter, patterns.alightAfter].map((seconds) => Array.from(seconds, (each) => each / 60));
  };
  expect(minutesOf(undefined)).toEqual([[0, 10, 100], [0, 10, 100]]);
  expect(minutesOf("공개")).toEqual([[0, 6, 90], [0, 12.5, 105]]);
  expect(minutesOf("거리")).toEqual([[0, 6, 60], [0, 12.5, 125]]);
});

describe("막차를 늦추는 밤", () => {
  const timetable: TimetableFile = {
    lines: [{ name: "501", kind: "간선" }],
    timetables: [],
    frequencies: [
      { line: 0, stops: [0, 1], minutes: [0, 20], first: 300, last: 1340, every: 10 },
      { line: 0, stops: [0, 1], minutes: [0, 20], first: 1450, last: 1450, every: 0, isLate: true }
    ]
  };
  const usual = buildNetwork(stops, timetable);
  const late = buildNetwork(stops, timetable, true);
  const [work, home] = [0, 1].map((stop) => ({ x: usual.x[stop], y: usual.y[stop] }));
  const ride = (network: typeof usual, leave: number) =>
    findRoute(network, work, home, leave * 60)?.steps.find((step) => step.mode === "board");

  it("평소의 막차가 떠난 뒤에 마지막 한 대가 더 있다", () => {
    expect(ride(usual, 1339)).toBeUndefined();
    expect(ride(late, 1339)).toMatchObject({ trip: 1450 * 60 });
    expect(ride(late, 1449)).toBeUndefined();
  });

  it("그 전에는 평소처럼 다닌다", () => {
    for (const leave of [400, 1000, 1337]) expect(ride(late, leave)).toEqual(ride(usual, leave));
  });
});

/** 앞 구간이 끝나기 전에 다음 구간이 시작되지 않는다. */
function expectInOrder({ leave, arrive, legs }: Journey, label: string) {
  let clock = leave;
  for (const leg of legs) {
    if (leg.mode === "walk") {
      clock += leg.seconds;
      continue;
    }
    expect(leg.depart, label).toBeGreaterThanOrEqual(clock);
    expect(leg.arrive, label).toBeGreaterThanOrEqual(leg.depart + ((leg as Ride).wait ?? 0));
    clock = leg.arrive;
  }
  expect(clock, label).toBe(arrive);
}
