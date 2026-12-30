import { describe, expect, it } from "vitest";
import { pathsOf, whereAt } from "../src/engine/along.ts";
import type { Journey, Ride } from "../src/engine/journey.ts";
import { BRISK_WALK, chase, reachOf, type Situation } from "../src/guide/chase.ts";
import { addFix, paceOf, speedNow, speedOverall, type Fix } from "../src/guide/pace.ts";
import { stagesOf, stopsLeft, targetOf } from "../src/guide/stages.ts";
import type { Approaching, Live } from "../src/live/approaching.ts";
import type { Stops } from "../src/network/network.ts";
import { hours } from "../src/plan/clock.ts";
import { traceAlong } from "../src/shapes/trace.ts";

const NOON = hours(24);
const east = (meters: number) => ({ x: meters, y: 0 });
const fixAt = (at: number, meters: number, more: Partial<Fix> = {}): Fix => ({ at, place: east(meters), accuracy: 8, speed: null, ...more });
/** 1초마다 speed(m/s)로 seconds초 동안 걸은 자취 */
const walked = (seconds: number, speed: number, from = 0) =>
  Array.from({ length: seconds + 1 }, (_, i) => fixAt(NOON + i, from + i * speed));
const track = (fixes: Fix[]) => fixes.reduce<Fix[]>(addFix, []);

describe("페이스", () => {
  it("뛰어간 거리로 1km에 몇 초인지 잰다", () => {
    const fixes = track(walked(30, 2.5));
    expect(paceOf(speedNow(fixes, NOON + 30))).toBeCloseTo(400);
  });

  it("위치가 몇 m씩 흔들려도 크게 부풀지 않는다", () => {
    const shaky = track(walked(60, 2).map((fix, i) => ({ ...fix, place: { x: fix.place.x, y: i % 2 ? 3 : -3 } })));
    expect(speedNow(shaky, NOON + 60)!).toBeLessThan(2.6);
  });

  it("신호등에 멈춰 있으면 지금은 0이고, 멈춘 때까지 넣은 빠르기는 줄어든다", () => {
    const fixes = track(walked(30, 2));
    expect(speedNow(fixes, NOON + 60)).toBe(0);
    expect(speedOverall(fixes, NOON + 60)).toBeCloseTo(1);
  });

  it("몇 초도 지켜보지 않았으면 모른다고 한다", () => {
    expect(speedNow(track(walked(3, 2)), NOON + 3)).toBeNull();
    expect(speedNow([], NOON)).toBeNull();
  });

  it("흐릿한 위치는 버리고, 갑자기 튄 위치부터는 새로 잰다", () => {
    const fixes = track(walked(10, 2));
    expect(addFix(fixes, fixAt(NOON + 11, 300, { accuracy: 200 }))).toEqual(fixes);
    expect(addFix(fixes, fixAt(NOON + 11, 900))).toHaveLength(1);
  });
});

describe("차를 탈 수 있는지", () => {
  const situation = (more: Partial<Situation> = {}): Situation => ({ now: NOON, meters: 600, access: 0, waiting: 0, speed: 1.2, pace: 450, ...more });

  it("넉넉함 · 서두르기 · 뛰기 · 놓침을 가른다", () => {
    const verdictIn = (seconds: number) => chase(situation(), NOON + seconds).verdict;
    expect([700, 500, 300, 200].map(verdictIn)).toEqual(["easy", "hurry", "run", "missed"]);
  });

  it("역에서는 승강장까지 내려가는 시간도 든다", () => {
    expect(chase(situation(), NOON + 620).verdict).toBe("easy");
    expect(chase(situation({ access: 180 }), NOON + 620).verdict).not.toBe("easy");
    expect(reachOf(situation({ access: 180 })).running - reachOf(situation()).running).toBe(90);
  });

  it("신호등에서 기다릴 시간도 든다. 신호가 맞으면 탈 수 있는 차는 놓친다고 하지 않는다", () => {
    expect(chase(situation({ waiting: 60 }), NOON + 620).verdict).toBe("hurry");
    expect(chase(situation({ waiting: 60 }), NOON + 280).verdict).toBe("run");
  });

  it("정해 둔 페이스보다 빨리 뛰고 있으면 그 빠르기로 센다", () => {
    expect(chase(situation({ speed: 3 }), NOON + 210).verdict).toBe("run");
  });

  it("신호에 걸려 서 있어도 닿는 때를 끝없이 미루지 않는다", () => {
    expect(reachOf(situation({ speed: 0 })).steady).toBe(NOON + 1000);
  });

  it("알려 준 페이스대로 뛰면 30초 먼저 닿는다", () => {
    const { needed } = chase(situation(), NOON + 300);
    expect(needed).toBeLessThan(BRISK_WALK);
    expect((600 / 1000) * needed).toBeCloseTo(270);
  });
});

/** 정류장 0~4가 500m씩 떨어져 한 줄로 있다. */
const stops = {
  x: [0, 500, 1000, 1500, 2000],
  y: [0, 0, 0, 0, 0],
  names: ["가", "나", "다", "라", "마"],
  stationLines: [],
  depths: []
} as unknown as Stops;
const ride = (more: Partial<Ride> = {}): Ride => ({
  mode: "ride",
  line: { name: "9000", kind: "광역" },
  stops: [1, 2, 3],
  towards: 4,
  depart: NOON + 600,
  arrive: NOON + 1200,
  slack: 0,
  isLast: true,
  approach: [],
  trains: [],
  opensAt: 0,
  ...more
}) as Ride;
const journey: Journey = {
  leave: NOON,
  arrive: NOON + 1500,
  legs: [{ mode: "walk", seconds: 400 }, ride(), { mode: "walk", seconds: 300 }]
} as Journey;

describe("길안내 단계", () => {
  it("타러 가기 → 타고 가기 → 집까지 걷기", () => {
    expect(stagesOf(journey).map(({ kind }) => kind)).toEqual(["board", "ride", "home"]);
  });

  it("걷지 않고 갈아타도 다음 차를 잡는 단계가 있다", () => {
    const legs = [ride(), ride({ stops: [3, 4], depart: NOON + 1300, arrive: NOON + 1500 })];
    const stages = stagesOf({ ...journey, legs });
    expect(stages.map(({ kind }) => kind)).toEqual(["board", "ride", "board", "ride"]);
    expect(stages[2]).toMatchObject({ onward: { leave: NOON + 1200 } });
  });

  it("내릴 곳까지 남은 정류장을 세고, 노선에서 멀면 모른다고 한다", () => {
    expect(stopsLeft(ride(), stops, east(1040))).toBe(1);
    expect(stopsLeft(ride(), stops, { x: 1000, y: 5000 })).toBeNull();
  });
});

describe("잡으러 갈 차", () => {
  const seen = (seconds: number, isLast = false) => ({ id: String(seconds), arrival: NOON + seconds, isLast, ahead: [1] }) as Approaching;
  const live = (...vehicles: Approaching[]) => ({ ride: ride(), walk: 0, vehicles, mine: null, isGone: false }) as Live;
  const reach = { steady: NOON + 500, running: NOON + 250 };
  const arrivals = (...args: Parameters<typeof targetOf>) => targetOf(...args).map((target) => target && target.arrival - NOON);

  it("실시간을 모르면 시각표의 차를 잡으러 간다", () => {
    expect(arrivals(ride(), null, reach)).toEqual([600, null]);
  });

  it("지금처럼 가도 타는 차가 있으면 그 차를, 없으면 뛰어서 타는 차를 고른다", () => {
    expect(arrivals(ride({ isLast: false }), live(seen(300), seen(560)), reach)).toEqual([560, null]);
    expect(arrivals(ride({ isLast: false }), live(seen(300)), { steady: NOON + 900, running: NOON + 250 })).toEqual([300, 600]);
  });

  it("막차가 오는 것이 보이면 시각표의 막차를 또 있는 차로 치지 않는다", () => {
    expect(arrivals(ride(), live(seen(200, true)), reach)).toEqual([200, null]);
  });

  it("배차간격만 아는 버스는 보이는 차가 없으면 언제 오는지 모른다", () => {
    expect(arrivals(ride({ wait: 900 }), null, reach)).toEqual([null, null]);
  });
});

describe("길 위의 내 자리", () => {
  const paths = pathsOf(traceAlong(stops, new Map()), east(0), east(2000), journey.legs);
  const xAt = (seconds: number) => whereAt(journey, paths, NOON + seconds);

  it("걷고, 기다리고, 타고, 내려서 걷는다", () => {
    expect(xAt(200)).toEqual({ leg: 0, place: east(250) });
    expect(xAt(500)).toEqual({ leg: 1, place: east(500) });
    expect(xAt(900)).toEqual({ leg: 1, place: east(1000) });
    expect(xAt(1350)).toEqual({ leg: 2, place: east(1750) });
  });

  it("나서기 전에는 나서는 곳에, 닿은 뒤에는 집에 있다", () => {
    expect(xAt(-60).place).toEqual(east(0));
    expect(xAt(9999).place).toEqual(east(2000));
  });
});
