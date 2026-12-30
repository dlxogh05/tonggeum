import { afterEach, describe, expect, it, vi } from "vitest";
import { distance, formatMeters, toPlane } from "../src/network/geo.ts";
import type { Journey } from "../src/engine/journey.ts";
import { formatClock, formatDuration, formatPace, formatSeconds, formatTime, hours, tonightAt } from "../src/plan/clock.ts";
import { describeEasy, describeHard, describeWait } from "../src/plan/compare.ts";
import { readLink, writeLink } from "../src/plan/link.ts";
import { invitationTo, partingOf } from "../src/plan/parting.ts";
import { EMPTY_PLAN, type Home, type Plan } from "../src/plan/plan.ts";
import { openPlan, savePlan } from "../src/plan/savedPlan.ts";

const seohyeon: Home = { name: "서현역", place: toPlane({ lat: 37.385, lon: 127.1233 }) };
const bupyeong: Home = { name: "부평역", place: toPlane({ lat: 37.4895, lon: 126.7245 }) };
const suwon: Home = { name: "수원역", place: toPlane({ lat: 37.2659, lon: 127.0002 }) };
const gangnam: Home = { name: "강남", place: toPlane({ lat: 37.498, lon: 127.0276 }) };

describe("오늘 밤", () => {
  const at = (text: string) => tonightAt(new Date(`${text}+09:00`));

  it("새벽 다섯 시까지는 어제의 밤이 이어진다", () => {
    expect(at("2027-01-04T23:30")).toMatchObject({ day: "weekday", time: hours(23.5) });
    expect(at("2027-01-05T01:10")).toMatchObject({ day: "weekday", time: hours(25) + 600 });
    expect(at("2027-01-05T04:59").midnight).toEqual(new Date("2027-01-04T00:00+09:00"));
    expect(at("2027-01-05T05:00").midnight).toEqual(new Date("2027-01-05T00:00+09:00"));
  });

  it("일요일 새벽은 토요일 시각표, 월요일 새벽은 휴일 시각표를 쓴다", () => {
    expect(at("2027-01-09T23:00").day).toBe("saturday");
    expect(at("2027-01-10T01:00").day).toBe("saturday");
    expect(at("2027-01-10T23:00").day).toBe("holiday");
    expect(at("2027-01-11T01:00").day).toBe("holiday");
  });

  it("공휴일은 평일이나 토요일이어도 휴일이다", () => {
    expect(at("2027-01-01T22:00").day).toBe("holiday");
    expect(at("2027-02-06T22:00").day).toBe("holiday");
    expect(at("2027-08-16T22:00").day).toBe("holiday");
    expect(at("2027-08-17T22:00").day).toBe("weekday");
  });

  it("첫차는 다음 날 시각표로 다닌다", () => {
    expect(at("2027-01-08T23:00").tomorrow).toBe("saturday");
    expect(at("2027-01-10T01:00").tomorrow).toBe("holiday");
    expect(at("2027-01-10T23:00").tomorrow).toBe("weekday");
  });

  it("서울시가 막차를 늦추는 밤은 12월 31일까지다", () => {
    expect(at("2026-12-30T22:00")).toMatchObject({ day: "late", tomorrow: "late" });
    expect(at("2027-01-01T01:00")).toMatchObject({ day: "late", tomorrow: "holiday" });
    expect(at("2027-01-01T22:00").day).toBe("holiday");
  });

  it("지하철이 2시까지 다니는 것은 12월 31일 밤에만 알린다", () => {
    expect(at("2026-12-30T23:00").news).toBeNull();
    expect(at("2026-12-31T23:00").news).toContain("새벽 2시");
    expect(at("2027-01-01T01:30").news).toContain("새벽 2시");
    expect(at("2027-01-01T05:00").news).toBeNull();
  });
});

describe("시각 적기", () => {
  it("자정을 넘기면 0시부터 다시 세고, 초는 버린다", () => {
    expect(formatTime(hours(24) + 60)).toBe("00:01");
    expect(formatTime(hours(23) + 59 * 60 + 59)).toBe("23:59");
    expect(formatTime(hours(28))).toBe("04:00");
  });

  it("걸리는 시간은 없는 단위를 빼고 적는다", () => {
    expect(formatDuration(hours(1) + 300)).toBe("1시간 5분");
    expect(formatDuration(hours(2))).toBe("2시간");
    expect(formatDuration(59)).toBe("0분");
    expect(formatSeconds(725)).toBe("12분 5초");
    expect(formatSeconds(40)).toBe("40초");
  });

  it("거리는 1km부터 km로 적는다", () => {
    expect(formatMeters(847)).toBe("850m");
    expect(formatMeters(996)).toBe("1.0km");
    expect(formatMeters(5230)).toBe("5.2km");
  });
});

it("뛰면서 볼 시계와 페이스를 적는다", () => {
  expect([272, 59.4, 3725].map(formatClock)).toEqual(["4:32", "0:59", "1:02:05"]);
  expect(formatPace(400)).toBe(`6'40"`);
});

describe("두 길을 견주는 말", () => {
  /** 23시에서 leave분 뒤에 나서서 walk분 걷고 names의 차를 차례로 타는 길 */
  const journeyOf = (leave: number, arrive: number, walk: number, ...names: string[]) => {
    const at = (minute: number) => hours(23) + minute * 60;
    const rides = names.map((name, i) => ({ mode: "ride", line: { name }, stops: [i, i + 1], depart: at(60) }));
    return { leave: at(leave), arrive: at(arrive), legs: [{ mode: "walk", seconds: walk * 60 }, ...rides] } as unknown as Journey;
  };

  it("편한 길은 무엇이 덜 드는지, 힘든 길은 무엇이 더 드는지 적는다", () => {
    const [easy, hard] = [journeyOf(0, 90, 8, "2호선"), journeyOf(20, 110, 21, "9000", "N37")];
    expect(describeEasy(easy, hard)).toBe("힘든 길보다 20분 먼저 나서는 대신 13분 덜 걷고 1번 덜 갈아타요.");
    expect(describeHard(hard, easy)).toBe("편한 길보다 20분 더 있는 대신 13분 더 걷고 1번 더 갈아타요.");
  });

  it("같은 차를 타면 같은 차라고 적는다", () => {
    const [easy, hard] = [journeyOf(48, 105, 21, "9000"), journeyOf(51, 105, 21, "9000")];
    expect(describeEasy(easy, hard)).toContain("같은 차를 3분 일찍");
    expect(describeHard(hard, easy)).toContain("같은 차예요");
  });

  it("남은 차와 첫차는 나서는 때와 닿는 때로 견준다", () => {
    const [night, first] = [journeyOf(231, 399, 15, "N37"), journeyOf(290, 423, 5, "신분당선")];
    expect(describeWait(night, first, "첫차")).toBe("첫차보다 59분 먼저 나서서 24분 일찍 닿아요.");
  });
});

describe("약속 링크", () => {
  const base = "https://example.com/";
  const read = (url: string) => readLink(new URL(url).hash);

  it("집과 조건이 그대로 돌아온다", () => {
    const conditions = { day: "saturday", deadline: hours(23), maxWalk: 10 * 60 } as const;
    const received = read(writeLink({ ...EMPTY_PLAN, ...conditions, mine: seohyeon, friends: [bupyeong] }, null, base))!;
    expect(received.homes.map(({ name }) => name)).toEqual(["서현역", "부평역"]);
    expect(received).toMatchObject({ ...conditions, meetAt: null });
    received.homes.forEach(({ place }, i) => expect(distance(place, [seohyeon, bupyeong][i].place)).toBeLessThan(80));
  });

  it("집 위치는 서버로 가지 않는 # 뒤에만 적힌다", () => {
    const { pathname, search, hash } = new URL(writeLink({ ...EMPTY_PLAN, mine: seohyeon }, null, base));
    expect(pathname + search).toBe("/");
    expect(hash).toContain("home=");
  });

  it("이름에 쉼표나 &가 있어도 된다", () => {
    const home = { ...seohyeon, name: "A&B, 101동" };
    expect(read(writeLink({ ...EMPTY_PLAN, mine: home }, null, base))!.homes[0].name).toBe("A&B, 101동");
  });

  it("알아볼 수 없는 링크는 없는 것으로 친다", () => {
    expect(readLink("")).toBeNull();
    expect(readLink("#home=여기,저기,우리집")).toBeNull();
    expect(readLink("#home=37.4,127.1,집&at=강남&day=someday&until=-3&walk=멀리")).toMatchObject({
      meetAt: null,
      day: null,
      deadline: null,
      maxWalk: null
    });
  });
});

describe("헤어질 시각", () => {
  const homes = [seohyeon, bupyeong];
  const at = (leave: number) => ({ leave, arrive: leave, legs: [] });
  const leaving = (...times: number[]) => ({ last: times.map(at), overnight: null });

  it("막차가 가장 이른 집에 맞추고, 누구 하나라도 못 가면 없다", () => {
    const parting = partingOf(homes, [leaving(hours(24.5), hours(23)), leaving(hours(24.25))]);
    expect(parting).toEqual({ until: hours(24.25), first: bupyeong, overnight: hours(24.25) });
    expect(invitationTo("강남", parting!, true)).toBe(
      "강남에서 00:15에 해산하면 모두 막차로 집에 가요.\n먼저 일어날 사람: 부평역"
    );
    expect(partingOf(homes, [leaving(hours(24)), leaving()])).toBeNull();
  });

  it("심야버스가 있는 집은 심야버스로, 없는 집은 막차로 센 것 가운데 이른 쪽까지 더 있을 수 있다", () => {
    const lateBus = { ...leaving(hours(24)), overnight: at(hours(27)) };
    expect(partingOf(homes, [lateBus, leaving(hours(25))])).toEqual({
      until: hours(24),
      first: seohyeon,
      overnight: hours(25)
    });
  });
});

describe("저장해 둔 약속", () => {
  const visit = (hash: string, saved: Plan | string) => {
    const store = new Map([["tonggeum", typeof saved === "string" ? saved : JSON.stringify(saved)]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value)
    });
    vi.stubGlobal("location", { hash, pathname: "/", search: "" });
    vi.stubGlobal("history", { replaceState: vi.fn() });
    return openPlan();
  };
  afterEach(() => vi.unstubAllGlobals());

  it("링크로 받은 집은 친구 집이 되고, 내 집은 두 번 들어가지 않는다", () => {
    const theirs = { ...EMPTY_PLAN, mine: bupyeong, friends: [seohyeon, suwon] };
    const sent = new URL(writeLink(theirs, gangnam, "https://example.com/"));
    const { plan, meetAt } = visit(sent.hash, { ...EMPTY_PLAN, mine: seohyeon });
    expect(plan.mine).toEqual(seohyeon);
    expect(plan.friends.map(({ name }) => name)).toEqual(["부평역", "수원역"]);
    expect(meetAt?.name).toBe("강남");
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/");
  });

  it("링크가 없으면 지난번 그대로 연다", () => {
    const plan = { ...EMPTY_PLAN, mine: seohyeon, friends: [suwon], deadline: hours(24) };
    expect(visit("", plan)).toEqual({ plan, meetAt: null });
    savePlan(EMPTY_PLAN);
    expect(openPlan().plan).toEqual(EMPTY_PLAN);
  });

  it("저장된 것이 망가져 있으면 처음부터 시작한다", () => {
    expect(visit("", "{망가짐").plan).toEqual(EMPTY_PLAN);
  });
});
