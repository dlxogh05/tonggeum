import { describe, expect, it } from "vitest";
import { findDepartures } from "../src/engine/departures.ts";
import { trainsAround } from "../src/engine/trains.ts";
import { toDeltas, type Line } from "../src/network/format.ts";
import { buildNetwork } from "../src/network/network.ts";
import { hours } from "../src/plan/clock.ts";

const LINE: Line = { name: "9호선", kind: "지하철" };

/** 지름이 2km쯤 되는 고리에 역 8개가 고르게 있다. 시각은 23시부터 센 분이다. */
const networkOf = (trains: { number: number; stops: number[]; minutes: number[] }[]) => {
  const around = Array.from({ length: 8 }, (_, i) => (i / 8) * 2 * Math.PI);
  return buildNetwork(
    {
      collectedOn: {},
      stationLines: around.map(() => LINE.name),
      depths: [],
      names: around.map((_, i) => `${i}역`),
      district: [],
      districts: [],
      lat: toDeltas(around.map((angle) => 3_750_000 + Math.round(1000 * Math.sin(angle)))),
      lon: toDeltas(around.map((angle) => 12_700_000 + Math.round(1260 * Math.cos(angle))))
    },
    {
      lines: [LINE],
      frequencies: [],
      timetables: trains.map(({ number, stops, minutes }) => ({
        line: 0,
        stops: toDeltas(stops),
        trips: [toDeltas(minutes.map((minute) => 23 * 60 + minute))],
        numbers: [number]
      }))
    }
  );
};

const at = (minute: number) => hours(23) + minute * 60;

describe("타는 곳에 오는 열차를 시각표에서 뽑으면", () => {
  it("급행이 서지 않고 지나치는 역도 지나는 시각과 함께 들어 있다", () => {
    const network = networkOf([
      { number: 9001, stops: [0, 1, 2, 3, 4], minutes: [0, 2, 4, 6, 8] },
      { number: 9501, stops: [0, 3, 4], minutes: [10, 13, 15] }
    ]);
    const [local, express] = trainsAround(network, LINE, 3, 4, at(6));
    expect(local.approach.map(({ stop }) => stop)).toEqual([0, 1, 2, 3]);
    expect(express).toMatchObject({ number: 9501, terminal: 4, arrive: at(15), isLast: true });
    expect(express.approach.map(({ stop, time }) => [stop, Math.round((time - at(0)) / 60)])).toEqual([[0, 10], [1, 11], [2, 12], [3, 13]]);
  });

  it("순환선에서 거꾸로 도는 열차의 길로 채우지 않는다", () => {
    const network = networkOf([
      { number: 2001, stops: [0, 1, 2, 3], minutes: [0, 2, 4, 6] },
      { number: 2002, stops: [1, 0, 7, 6, 5, 4, 3, 2], minutes: [0, 2, 4, 6, 8, 10, 12, 14] }
    ]);
    const [train] = trainsAround(network, LINE, 2, 3, at(4));
    expect(train.approach.map(({ stop }) => stop)).toEqual([0, 1, 2]);
  });

  it("내리는 곳까지 가지 않거나 한 시간 넘게 떨어진 열차는 빠진다", () => {
    const network = networkOf([
      { number: 1, stops: [0, 1, 2], minutes: [0, 2, 4] },
      { number: 3, stops: [0, 1, 2, 3], minutes: [10, 12, 14, 16] },
      { number: 5, stops: [0, 1, 2, 3], minutes: [80, 82, 84, 86] }
    ]);
    expect(trainsAround(network, LINE, 1, 3, at(12)).map(({ number, isLast }) => [number, isLast])).toEqual([[3, false]]);
  });
});

it("정류장 시간표에는 내릴 곳까지 가는 차만 이른 것부터 있다", () => {
  const network = networkOf([
    { number: 9003, stops: [0, 1, 2, 3], minutes: [20, 22, 24, 26] },
    { number: 9001, stops: [0, 1, 2, 3], minutes: [0, 2, 4, 6] },
    { number: 9005, stops: [0, 1], minutes: [30, 32] }
  ]);
  expect(findDepartures(network, LINE, 1, 3)).toEqual({ times: [at(2), at(22)], every: null });
});
