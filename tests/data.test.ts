import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findLastRoutes } from "../src/engine/journey.ts";
import { rankMeetings } from "../src/engine/meeting.ts";
import { findNight, lastFrom, withoutOvernight } from "../src/engine/night.ts";
import { dayTypes, type PlacesFile, type StopsFile, type TimetableFile } from "../src/network/format.ts";
import { LIVE_NAMES } from "../src/live/stations.ts";
import { distance, toPlane } from "../src/network/geo.ts";
import { accessSeconds, buildNetwork, pointOf, type Stops } from "../src/network/network.ts";
import { hours } from "../src/plan/clock.ts";

const read = <T>(name: string) => JSON.parse(readFileSync(`src/data/${name}.json`, "utf8")) as T;
const stopsFile = read<StopsFile>("stops");
const areas = read<PlacesFile>("places").areas.map(toPlane);

const HOMES = {
  서현역: { lat: 37.385, lon: 127.1233 },
  부평역: { lat: 37.4895, lon: 126.7245 },
  의정부역: { lat: 37.7386, lon: 127.0459 }
};
const DEADLINE = hours(29);
/** 시속 120km를 초속으로. 이보다 빠른 구간이 있으면 역 순서나 좌표가 틀린 것이다. */
const FASTEST = 120 / 3.6;
/** 길까지 찾는 것은 느려서 번화가 열몇 곳에 한 번만 한다. */
const SAMPLE_EVERY = 12;

it("실시간 정보에 다른 이름으로 올라 있는 역이 모두 자료에 있다", () => {
  const { stationLines, names } = stopsFile;
  const known = new Set(stationLines.flatMap((line, i) => [names[i], `${line} ${names[i]}`]));
  expect(Object.keys(LIVE_NAMES).filter((name) => !known.has(`${name}역`))).toEqual([]);
});

it("서울 지하철역은 승강장이 깊을수록 오래 걸어 내려간다", () => {
  const { stationLines, names, depths } = stopsFile;
  expect(depths.filter((depth) => depth !== null).length).toBeGreaterThan(280);
  const stops = { stationLines, depths } as unknown as Stops;
  const accessOf = (line: string, name: string) =>
    accessSeconds(stops, stationLines.findIndex((each, i) => each === line && names[i] === name));
  // 산성역은 가장 깊은 역, 충무로역은 보통, 모란역(수인분당선)은 깊이를 모르는 역이다.
  expect(accessOf("8호선", "산성역")).toBeGreaterThan(4 * 60);
  expect(accessOf("4호선", "충무로역")).toBeLessThan(3 * 60);
  expect(accessOf("수인분당선", "모란역")).toBe(120);
});

it("버스가 서지 않고 지나가는 다리나 나들목은 정류장으로 나오지 않는다", () => {
  expect(stopsFile.names.filter((name) => /\((가상|경유|미정차|미경유|무정차|통과)/.test(name))).toEqual([]);
});

it("서울에 오는 경기·인천 버스는 공개된 막차 시각으로 센다", () => {
  const { frequencies } = read<TimetableFile>("weekday");
  const lines = frequencies.flatMap(({ line, estimated }) => (estimated === "공개" ? [line] : []));
  expect(new Set(lines).size).toBeGreaterThan(400);
});

it("서울역은 어느 노선으로 와도 다른 노선으로 갈아탈 수 있다", () => {
  const { walks, names, stationLines } = buildNetwork(stopsFile, read<TimetableFile>("weekday"));
  const platforms = stationLines.flatMap((_, stop) => (names[stop] === "서울역" ? [stop] : []));
  expect(platforms.map((stop) => stationLines[stop]).sort()).toEqual(["1호선", "4호선", "GTX-A", "경의중앙선", "공항철도"]);
  for (const stop of platforms) {
    const near = [...walks.to.subarray(walks.start[stop], walks.start[stop + 1])];
    expect(near).toEqual(expect.arrayContaining(platforms.filter((other) => other !== stop)));
  }
});

/** 새로 받은 시각표가 이상하면 배포하기 전에 여기서 걸린다. */
describe.each(dayTypes)("배포하는 자료, %s", (day) => {
  const network = buildNetwork(stopsFile, read<TimetableFile>(day));

  it("열차가 낼 수 없는 빠르기로 다음 역에 가거나, 두 역이 한자리에 있지 않다", () => {
    const { patterns, lines, names } = network;
    const odd = new Set<string>();
    for (let p = 0; p < patterns.count; p++) {
      if (lines[patterns.line[p]].kind !== "지하철") continue;
      const length = patterns.start[p + 1] - patterns.start[p];
      for (let i = 1; i < length; i++) {
        const [from, to] = [i - 1, i].map((position) => patterns.stops[patterns.start[p] + position]);
        const meters = distance(pointOf(network, from), pointOf(network, to));
        const leaps = Array.from({ length: patterns.trips[p] }, (_, trip) => {
          const at = patterns.timesAt[p] + trip * length + i;
          // 시각은 분까지만 적혀 있다.
          return meters / (patterns.times[at] - patterns.times[at - 1] + 60) > FASTEST;
        });
        if (meters < 250 || leaps.some(Boolean)) odd.add(`${lines[patterns.line[p]].name} ${names[from]}→${names[to]}`);
      }
    }
    expect([...odd]).toEqual([]);
  });

  it("한 노선에 번호가 같은 열차가 없어서 실시간 열차와 맞출 수 있다", () => {
    const { patterns, lines } = network;
    const seen = new Set<string>();
    const twice: string[] = [];
    for (let p = 0; p < patterns.count; p++) {
      for (let trip = 0; trip < patterns.trips[p]; trip++) {
        const train = `${lines[patterns.line[p]].name} ${patterns.numbers[patterns.numbersAt[p] + trip]}`;
        if (seen.has(train) && !train.endsWith(" 0")) twice.push(train);
        seen.add(train);
      }
    }
    expect(seen.size).toBeGreaterThan(5000);
    expect(twice).toEqual([]);
  });

  it.each(Object.entries(HOMES))("%s에 사는 사람이 번화가에서 돌아온다", (_, home) => {
    const night = findNight(network, withoutOvernight(network), toPlane(home), DEADLINE);
    const evenings = rankMeetings([night], areas);
    expect(evenings.length).toBeGreaterThan(areas.length * 0.95);
    expect(evenings.at(-1)!.until).toBeGreaterThan(hours(20));

    for (const { area, until } of evenings.filter((_, i) => i % SAMPLE_EVERY === 0)) {
      const { network, curfews } = lastFrom(night, areas[area]);
      const [latest] = findLastRoutes(network, curfews, areas[area]);
      expect(latest.leave).toBe(until);
      expect(latest.arrive).toBeLessThanOrEqual(DEADLINE);
    }
  });
});
