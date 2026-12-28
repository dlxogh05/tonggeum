import { describe, expect, it } from "vitest";
import { countLit } from "../src/app/lit.ts";
import { findCurfews, mergeCurfews, NEVER } from "../src/engine/curfew.ts";
import { rankMeetings } from "../src/engine/meeting.ts";
import { DAWN, EVENING, hours } from "../src/plan/clock.ts";
import { reminderFile } from "../src/share/calendar.ts";
import { createRandom, createRandomNetwork, randomPoint } from "./randomNetwork.ts";

describe("켜져 있는 정류장 수", () => {
  it("그 시각까지 막차가 남은 곳을 하나씩 센 것과 같다", () => {
    const random = createRandom(7);
    const curfews = Int32Array.from({ length: 5000 }, () => (random.next() < 0.1 ? NEVER : random.integer(hours(18), hours(30))));
    const lit = countLit(curfews);
    for (let time = EVENING; time <= DAWN; time += 60) {
      expect(lit[(time - EVENING) / 60]).toBe(curfews.filter((curfew) => curfew >= time).length);
    }
  });
});

describe("다 같이 있을 수 있는 동네", () => {
  it("가장 먼저 일어나는 사람에게 맞추고, 못 가는 사람이 있는 동네는 뺀다", () => {
    let ranked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const everyone = [randomPoint(random), randomPoint(random)].map((home) => findCurfews(network, home, hours(26)));
      const areas = Array.from({ length: 6 }, () => randomPoint(random));
      const meetings = rankMeetings(network, everyone, areas);
      const alone = everyone.map((curfews) => new Map(rankMeetings(network, [curfews], areas).map((m) => [m.area, m.until])));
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
    expect([...mergeCurfews({ home: { x: 0, y: 0 }, deadline: 1000, byRides: rounds })]).toEqual([500, 100, 400]);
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
