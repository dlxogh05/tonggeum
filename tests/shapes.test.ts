import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUS, traceShapes, TRAIN, type Pair } from "../pipeline/build/shapes.ts";
import { TrackGraph, type Track } from "../pipeline/build/trackGraph.ts";
import { toFleet } from "../src/app/scene.ts";
import type { Live } from "../src/live/approaching.ts";
import { dayTypes, fromDeltas, type StopsFile, type TimetableFile } from "../src/network/format.ts";
import { distance, type Point } from "../src/network/geo.ts";
import { pointOf, readStops, type Stops } from "../src/network/network.ts";
import { packShapes, unpackShapes, type ShapesFile } from "../src/shapes/format.ts";
import { linkKey, traceAlong } from "../src/shapes/trace.ts";
import { lengthOf } from "../src/streets/graph.ts";

const at = (x: number, y: number): Point => ({ x, y });
/** 두 쪽으로 다니는 길 */
const road = (...path: Point[]): Track => ({ path, along: 1, against: 1 });
const oneway = (...path: Point[]): Track => ({ path, along: 1, against: 8 });
const shapesOn = (tracks: Track[], places: Point[], pairs: Pair[], stopping = BUS) =>
  traceShapes(new TrackGraph(tracks), (stop) => places[stop], pairs, stopping);

describe("정류장 사이를 도로로 잇기", () => {
  // 큰길이 직각으로 꺾이고, 정류장은 길에서 10m 떨어져 있다.
  const corner = [road(at(0, 0), at(300, 0)), road(at(300, 0), at(300, 300))];

  it("곧게 가로지르지 않고 도로를 따라 돌아간다", () => {
    const [path] = shapesOn(corner, [at(100, -10), at(310, 200)], [[0, 1]]);
    expect(path[0]).toEqual(at(100, 0));
    expect(path).toContainEqual(at(300, 0));
    expect(path.at(-1)).toEqual(at(300, 200));
    expect(lengthOf(path)).toBeCloseTo(400);
  });

  it("앞 선이 끝난 자리에서 다음 선이 시작한다", () => {
    const [first, second] = shapesOn(corner, [at(50, -10), at(200, -10), at(310, 200)], [[0, 1], [1, 2]]);
    expect(first.at(-1)).toEqual(second[0]);
  });

  it("길 건너에 서더라도 가는 쪽 차로를 고른다", () => {
    // 동쪽으로 가는 차로는 아래(y=0), 서쪽으로 가는 차로는 위(y=20)다. 정류장은 두 차로 가운데에서 위에 조금 더 가깝다.
    const divided = [oneway(at(0, 0), at(900, 0)), oneway(at(900, 20), at(0, 20)), road(at(0, 0), at(0, 20)), road(at(900, 0), at(900, 20))];
    const places = [at(200, 11), at(500, 11), at(800, 11)];
    const paths = shapesOn(divided, places, [[0, 1], [1, 2]]);
    expect(paths.flat().every(({ y }) => y === 0)).toBe(true);
  });

  it("이어진 길이 없으면 곧게 잇는다", () => {
    const apart = [road(at(0, 0), at(100, 0)), road(at(1000, 0), at(1100, 0))];
    expect(shapesOn(apart, [at(50, 5), at(1050, 5)], [[0, 1]])).toEqual([[at(50, 0), at(1050, 0)]]);
  });

  it("가까운 길이 없는 정류장은 제자리에 둔다", () => {
    expect(shapesOn(corner, [at(100, 0), at(5000, 5000)], [[0, 1]])).toEqual([[at(100, 0), at(5000, 5000)]]);
  });

  it("두 줄 가운데 한 줄씩 끊긴 철길은 역에서 옆줄로 넘어간다", () => {
    const rails = [road(at(0, 0), at(1500, 0)), road(at(500, 6), at(3000, 6))];
    const [first, second] = shapesOn(rails, [at(100, 3), at(1000, 3), at(2500, 3)], [[0, 1], [1, 2]], TRAIN);
    expect(lengthOf(first)).toBeCloseTo(900);
    expect(lengthOf(second)).toBeCloseTo(1500);
    expect(distance(first.at(-1)!, second[0])).toBeLessThan(10);
  });
});

describe("지나는 선 담기", () => {
  const stops = { x: Float32Array.of(0, 100, 100, 300), y: Float32Array.of(5, 5, 105, 105) } as unknown as Stops;
  const shapes = [
    { from: 0, to: 1, path: [at(0, 0), at(100, 0)] },
    { from: 1, to: 2, path: [at(100, 0), at(110, 50), at(100, 100)] }
  ];
  const trace = traceAlong(stops, new Map(shapes.map(({ from, to, path }) => [linkKey(from, to), path])));

  it("담았다가 풀어도 그대로다", () => {
    expect(unpackShapes(packShapes(shapes))).toEqual(shapes);
  });

  it("정류장에서 도로로 나가 내리는 정류장까지 잇고, 모르는 데는 곧게 잇는다", () => {
    const path = trace([0, 1, 2, 3]);
    expect(path[0]).toEqual(at(0, 5));
    expect(path).toContainEqual(at(110, 50));
    expect(path.at(-1)).toEqual(at(300, 105));
  });

  it("오고 있는 버스는 지금 있는 자리부터 도로를 따라온다", () => {
    const bus = { id: "1", place: at(111, 50), at: 1, ahead: [2], arrival: 60, rideTime: 60, towards: 3, isLast: false };
    const live = { ride: { line: { name: "1", kind: "간선" }, stops: [2, 3] }, at: 0, walk: 0, vehicles: [bus], mine: bus, isGone: false } as unknown as Live;
    const [{ ahead }] = toFleet(trace, live)!.vehicles;
    expect(distance(ahead[0], bus.place)).toBeLessThan(2);
    expect(ahead.at(-1)).toEqual(at(100, 105));
    expect(ahead).not.toContainEqual(at(100, 0));
  });
});

describe("실제 자료의 선", () => {
  const read = <T>(name: string) => JSON.parse(readFileSync(`src/data/${name}.json`, "utf8")) as T;
  const stops = readStops(read<StopsFile>("stops"));
  const shapes = new Map(
    readdirSync("src/data/shapes").flatMap((file) =>
      unpackShapes(read<ShapesFile>(`shapes/${file.replace(".json", "")}`)).map(({ from, to, path }) => [linkKey(from, to), path] as const)
    )
  );
  const runs = dayTypes.flatMap((day) => {
    const { timetables, frequencies } = read<TimetableFile>(day);
    return [...timetables, ...frequencies].map((pattern) => fromDeltas(pattern.stops));
  });

  it("다니는 차마다 정류장 사이의 선이 빠짐없이 있고, 앞 선에 이어진다", () => {
    let [missing, broken] = [0, 0];
    for (const run of runs) {
      const paths = run.slice(1).map((stop, i) => shapes.get(linkKey(run[i], stop)));
      missing += paths.filter((path) => !path).length;
      const reach = run[0] < stops.stationLines.length ? TRAIN.hop * 2 : 1;
      broken += paths.slice(1).filter((path, i) => distance(paths[i]!.at(-1)!, path![0]) > reach).length;
    }
    expect({ missing, broken }).toEqual({ missing: 0, broken: 0 });
  });

  it("선이 정류장 옆에서 시작하고, 멀리 떨어진 정류장 사이도 거의 다 길을 찾는다", () => {
    let away = 0;
    let [distant, straight] = [0, 0];
    for (const [key, path] of shapes) {
      const [from, to] = key.split(">").map((stop) => pointOf(stops, Number(stop)));
      const { reach } = Number(key.split(">")[0]) < stops.stationLines.length ? TRAIN : BUS;
      if (distance(path[0], from) > reach + 1) away++;
      if (distance(from, to) < 1000) continue;
      distant++;
      if (path.length === 2) straight++;
    }
    expect(away).toBe(0);
    expect(straight / distant).toBeLessThan(0.05);
  });
});
