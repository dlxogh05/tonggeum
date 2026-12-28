import { afterEach, describe, expect, it, vi } from "vitest";
import { distance, formatMeters, toPlane } from "../src/network/geo.ts";
import { formatDuration, formatSeconds, formatTime, hours, tonightAt } from "../src/plan/clock.ts";
import { readLink, writeLink } from "../src/plan/link.ts";
import { EMPTY_PLAN, type Home, type Plan } from "../src/plan/plan.ts";
import { openPlan, savePlan } from "../src/plan/savedPlan.ts";

const seohyeon: Home = { name: "서현역", place: toPlane({ lat: 37.385, lon: 127.1233 }) };
const bupyeong: Home = { name: "부평역", place: toPlane({ lat: 37.4895, lon: 126.7245 }) };
const suwon: Home = { name: "수원역", place: toPlane({ lat: 37.2659, lon: 127.0002 }) };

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
    expect(at("2026-12-31T23:00")).toMatchObject({ day: "weekday", tomorrow: "holiday" });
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

describe("약속 링크", () => {
  const base = "https://example.com/";
  const read = (url: string) => readLink(new URL(url).hash);

  it("집과 조건이 그대로 돌아온다", () => {
    const plan: Plan = { ...EMPTY_PLAN, mine: seohyeon, friends: [bupyeong], day: "saturday", deadline: hours(23) };
    const received = read(writeLink(plan, base))!;
    expect(received.homes.map(({ name }) => name)).toEqual(["서현역", "부평역"]);
    expect(received).toMatchObject({ day: "saturday", deadline: hours(23) });
    received.homes.forEach(({ place }, i) => expect(distance(place, [seohyeon, bupyeong][i].place)).toBeLessThan(80));
  });

  it("집 위치는 서버로 가지 않는 # 뒤에만 적힌다", () => {
    const { pathname, search, hash } = new URL(writeLink({ ...EMPTY_PLAN, mine: seohyeon }, base));
    expect(pathname + search).toBe("/");
    expect(hash).toContain("home=");
  });

  it("이름에 쉼표나 &가 있어도 된다", () => {
    const home = { ...seohyeon, name: "A&B, 101동" };
    expect(read(writeLink({ ...EMPTY_PLAN, mine: home }, base))!.homes[0].name).toBe("A&B, 101동");
  });

  it("알아볼 수 없는 링크는 없는 것으로 친다", () => {
    expect(readLink("")).toBeNull();
    expect(readLink("#home=여기,저기,우리집")).toBeNull();
    expect(readLink("#home=37.4,127.1,집&day=someday&until=-3")).toMatchObject({ day: null, deadline: null });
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
    const sent = new URL(writeLink({ ...EMPTY_PLAN, mine: bupyeong, friends: [seohyeon, suwon] }, "https://example.com/"));
    const plan = visit(sent.hash, { ...EMPTY_PLAN, mine: seohyeon });
    expect(plan.mine).toEqual(seohyeon);
    expect(plan.friends.map(({ name }) => name)).toEqual(["부평역", "수원역"]);
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/");
  });

  it("링크가 없으면 지난번 그대로 연다", () => {
    const plan = { ...EMPTY_PLAN, mine: seohyeon, friends: [suwon], deadline: hours(24) };
    expect(visit("", plan)).toEqual(plan);
    savePlan(EMPTY_PLAN);
    expect(openPlan()).toEqual(EMPTY_PLAN);
  });

  it("저장된 것이 망가져 있으면 처음부터 시작한다", () => {
    expect(visit("", "{망가짐")).toEqual(EMPTY_PLAN);
  });
});
