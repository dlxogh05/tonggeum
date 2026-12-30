import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { waitAt } from "../src/guide/chase.ts";
import type { LiveSignals } from "../src/live/live.ts";
import { crossroadOf, signalOf, type Crossing } from "../src/live/signals.ts";
import type { CrossroadsFile } from "../src/network/format.ts";
import { SIGNAL_WAIT } from "../src/network/network.ts";

const crossing = (...[x1, y1, x2, y2]: [number, number, number, number]): Crossing => ({ from: { x: x1, y: y1 }, to: { x: x2, y: y2 } });
const back = ({ from, to }: Crossing): Crossing => ({ from: to, to: from });
const center = { x: 0, y: 0 };
const red = (seconds: number) => ({ isGreen: false, seconds });
const green = (seconds: number) => ({ isGreen: true, seconds });

describe("횡단보도의 신호 고르기", () => {
  /** 한 방향씩 차를 보내는 네거리라 넷이 모두 다르다. */
  const signals: LiveSignals["signals"] = { nt: green(20), et: red(40), st: red(70), wt: red(100) };

  it("북쪽에서 오는 차와 함께 켜지는 것은 교차로 서쪽의 횡단보도다. 어느 쪽에서 건너도 같다", () => {
    const [west, north, east, south] = [crossing(-15, 10, -15, -10), crossing(-10, 15, 10, 15), crossing(15, -10, 15, 10), crossing(10, -15, -10, -15)];
    for (const [where, expected] of [[west, signals.nt], [north, signals.et], [east, signals.st], [south, signals.wt]] as const) {
      expect(signalOf(where, center, signals)).toBe(expected);
      expect(signalOf(back(where), center, signals)).toBe(expected);
    }
  });

  it("길 가운데의 횡단보도는 하나뿐인 신호를 쓰고, 마주 보는 둘이 있으면 모른다고 한다", () => {
    const across = crossing(-10, 2, 10, 2);
    expect(signalOf(across, center, { wt: red(30) })).toEqual(red(30));
    expect(signalOf(back(across), center, { wt: red(30) })).toEqual(red(30));
    expect(signalOf(across, center, { wt: red(30), et: green(5) })).toBeNull();
  });

  it("그 자리의 신호가 없으면 반대쪽 횡단보도의 것을 대신 쓰지 않는다", () => {
    expect(signalOf(crossing(-15, 10, -15, -10), center, { st: green(20), et: red(5) })).toBeNull();
  });

  it("비스듬히 놓여도 가장 가까운 방향을 고른다", () => {
    expect(signalOf(crossing(-16, 8, -12, -12), center, { nt: green(9), ne: red(9) })).toEqual(green(9));
  });
});

describe("신호를 알려 주는 교차로", () => {
  it("45m 안에서 가장 가까운 교차로를 고른다", () => {
    const crossroads: CrossroadsFile = [[1, 40, 0], [2, 20, 0], [3, 500, 0]];
    expect(crossroadOf(crossing(0, -5, 0, 5), crossroads)?.id).toBe(2);
    expect(crossroadOf(crossing(300, -5, 300, 5), crossroads)).toBeNull();
  });

  it("서울 교차로의 번호와 자리가 실려 있다", () => {
    const crossroads: CrossroadsFile = JSON.parse(readFileSync("src/data/crossroads.json", "utf8"));
    expect(crossroads.length).toBeGreaterThan(2500);
    expect(new Set(crossroads.map(([id]) => id)).size).toBe(crossroads.length);
    for (const [, x, y] of crossroads) expect(Math.abs(x) < 25_000 && Math.abs(y) < 25_000).toBe(true);
  });
});

describe("신호등에서 기다릴 시간", () => {
  const crossingTime = 10;
  const waits = (signal: Parameters<typeof waitAt>[0], seconds: number) => waitAt(signal, seconds, crossingTime);

  it("초록불에 다 건널 수 있으면 기다리지 않는다", () => {
    expect(waits({ isGreen: true, left: 25 }, 15)).toBe(0);
    expect(waits({ isGreen: true, left: 24 }, 15)).toBe(SIGNAL_WAIT);
  });

  it("빨간불이면 켜질 때까지 기다리고, 켜진 바로 뒤에 닿으면 그대로 건넌다", () => {
    expect(waits({ isGreen: false, left: 40 }, 15)).toBe(25);
    expect(waits({ isGreen: false, left: 40 }, 48)).toBe(0);
    expect(waits({ isGreen: false, left: 40 }, 80)).toBe(SIGNAL_WAIT);
  });

  it("언제 바뀌는지 모르면 여느 때만큼 기다린다고 본다", () => {
    expect(waits(null, 15)).toBe(SIGNAL_WAIT);
  });
});
