import { describe, expect, it } from "vitest";
import { countAfter } from "../src/app/lit.ts";
import { findCurfews, isWorthwhile, mergeCurfews, NEVER } from "../src/engine/curfew.ts";
import { findLastRoutes } from "../src/engine/journey.ts";
import { rankMeetings } from "../src/engine/meeting.ts";
import { findNight, lastFrom, leaveByAt, withoutOvernight } from "../src/engine/night.ts";
import { buildNetwork } from "../src/network/network.ts";
import { DAWN, EVENING, hours } from "../src/plan/clock.ts";
import { reminderFile } from "../src/share/calendar.ts";
import { createRandom, createRandomFiles, createRandomNetwork, randomPoint } from "./randomNetwork.ts";

describe("켜져 있는 정류장 수", () => {
  it("그 시각까지 막차가 남은 곳을 하나씩 센 것과 같다", () => {
    const random = createRandom(7);
    const curfews = Int32Array.from({ length: 5000 }, () => (random.next() < 0.1 ? NEVER : random.integer(hours(18), hours(30))));
    const lit = countAfter(curfews);
    for (let time = EVENING; time <= DAWN; time += 60) {
      expect(lit[(time - EVENING) / 60]).toBe(curfews.filter((curfew) => curfew >= time).length);
    }
  });
});

describe("막차와 심야버스", () => {
  /** 첫차와 막차(분) */
  const linesWith = (hoursOf: Record<string, [number, number]>) =>
    buildNetwork(
      {
        collectedOn: {},
        stationLines: [],
        depths: [],
        district: [],
        districts: [],
        names: ["술집", "집"],
        lat: [3_750_000, 0],
        lon: [12_700_000, 5000]
      },
      {
        lines: Object.keys(hoursOf).map((name) => ({ name, kind: "일반" })),
        timetables: [],
        frequencies: Object.values(hoursOf).map(([first, last], line) => ({
          line,
          stops: [0, 1],
          minutes: [0, 20],
          first,
          last,
          every: 30
        }))
      }
    );

  it("밤 9시 뒤에 나와서 새벽 1시 반 넘어까지 다니는 노선만 심야버스로 친다", () => {
    const network = linesWith({
      "아침부터 2시까지": [330, 26 * 60],
      "자정부터 1시 20분까지": [24 * 60, 25 * 60 + 20],
      "밤새": [23 * 60, 27 * 60 + 30]
    });
    const kept = new Set([...withoutOvernight(network).visits.pattern].map((p) => network.lines[network.patterns.line[p]].name));
    expect([...kept]).toEqual(["아침부터 2시까지", "자정부터 1시 20분까지"]);
  });

  it("막차는 심야버스 노선이 아예 없을 때와 같고, 목록의 시각은 카드에 펼친 길과 같다", () => {
    const deadline = hours(29);
    let later = 0;
    let onlyOvernight = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const random = createRandom(seed);
      const [stops, timetable] = createRandomFiles(random);
      const [home, place] = [randomPoint(random), randomPoint(random)];
      // 배차간격만 아는 노선 셋에 하나꼴로 밤새 다니게 한다.
      const isOvernight = ({ line }: { line: number }) => line % 3 === 0;
      const frequencies = timetable.frequencies.map((pattern) =>
        isOvernight(pattern) ? { ...pattern, first: 23 * 60, last: 27 * 60, every: 30 } : pattern
      );
      const whole = buildNetwork(stops, { ...timetable, frequencies });
      const night = findNight(whole, withoutOvernight(whole), home, deadline);

      const ordinary = buildNetwork(stops, { ...timetable, frequencies: frequencies.filter((each) => !isOvernight(each)) });
      expect(night.ordinary.curfews.byRides, `씨앗 ${seed}`).toEqual(findCurfews(ordinary, home, deadline).byRides);

      const { last, overnight } = leaveByAt(night, place);
      const [lastRoute, latestRoute] = [lastFrom(night, place), night.overnight].map(
        ({ network, curfews }) => findLastRoutes(network, curfews, place)[0]?.leave ?? NEVER
      );
      expect(last, `씨앗 ${seed}`).toBe(lastRoute);
      expect(overnight, `씨앗 ${seed}`).toBe(isWorthwhile(latestRoute, last) ? latestRoute : last);
      if (overnight > last) later++;
      if (last !== NEVER && lastFrom(night, place) === night.overnight) onlyOvernight++;
    }
    expect(later).toBeGreaterThan(10);
    expect(onlyOvernight).toBeGreaterThan(5);
  });
});

describe("다 같이 있을 수 있는 동네", () => {
  it("가장 먼저 일어나는 사람에게 맞추고, 못 가는 사람이 있는 동네는 뺀다", () => {
    let ranked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const ordinary = withoutOvernight(network);
      const homes = [randomPoint(random), randomPoint(random)];
      const everyone = homes.map((home) => findNight(network, ordinary, home, hours(26)));
      const areas = Array.from({ length: 6 }, () => randomPoint(random));
      const meetings = rankMeetings(everyone, areas);
      const alone = everyone.map((night) => new Map(rankMeetings([night], areas).map((m) => [m.area, m.until])));
      for (const { area, until, leaveBy } of meetings) {
        expect(leaveBy, `씨앗 ${seed}`).toEqual(alone.map((until) => until.get(area)));
        expect(until).toBe(Math.min(...leaveBy));
      }
      expect(meetings.length).toBe(areas.filter((_, area) => alone.every((until) => until.has(area))).length);
      expect(meetings.map(({ until }) => until)).toEqual(meetings.map(({ until }) => until).toSorted((a, b) => b - a));
      ranked += meetings.length;
    }
    expect(ranked).toBeGreaterThan(200);
  });
});

describe("정류장마다 시각 하나로 줄이기", () => {
  it("덜 타는 길보다 5분 넘게 늦출 때만 더 타는 길의 시각을 쓴다", () => {
    const rounds = [[NEVER, 100, 100], [500, 399, 400]].map((times) => {
      const leaveBy = Int32Array.from(times);
      return { boardBy: leaveBy, leaveBy };
    });
    expect([...mergeCurfews({ byRides: rounds })]).toEqual([500, 100, 400]);
  });
});

describe("나설 시간 알림", () => {
  it("달력이 읽을 수 있게 세계 표준시로 적고 15분 전에 울린다", async () => {
    const file = reminderFile({
      title: "강남에서 나설 시간",
      details: "서현역 01:55 도착; 402, 9000",
      at: new Date("2027-01-05T00:43+09:00")
    });
    const lines = (await file.text()).split("\r\n");
    expect(file.name).toBe("막차.ics");
    expect(lines).toContain("DTSTART:20270104T154300Z");
    expect(lines).toContain("SUMMARY:강남에서 나설 시간");
    expect(lines).toContain("DESCRIPTION:서현역 01:55 도착\\; 402\\, 9000");
    expect(lines).toContain("TRIGGER:-PT15M");
  });
});
