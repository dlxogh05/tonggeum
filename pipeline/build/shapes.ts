import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fromDeltas, type StopsFile, type TimetableFile } from "../../src/network/format.ts";
import { distance, type Point } from "../../src/network/geo.ts";
import { pointOf, readStops } from "../../src/network/network.ts";
import type { Shape } from "../../src/shapes/format.ts";
import { wayKinds, type StreetTile, type WayKind } from "../../src/streets/format.ts";
import { unpack } from "../../src/streets/graph.ts";
import { simplify } from "./streets.ts";
import { TrackGraph, type Foothold, type Track } from "./trackGraph.ts";
import { unpackTrack, type TracksFile } from "./tracks.ts";

/*
 * 자료에는 정류장의 자리만 있다. 버스가 정류장 사이를 어느 도로로 지나는지는 골목 자료의 찻길을,
 * 지하철은 철길을 따라 가장 덜 돌아가는 길로 찾는다.
 */

/** 버스가 다니기에 얼마나 나쁜지. 1m를 이만큼으로 친다. 걷는 길로는 다니지 않는다. */
const COST: Partial<Record<WayKind, number>> = { 큰길: 1, 자동차만: 0.8, 찻길: 1.1, 골목: 1.5, "사유지 길": 3 };
/** 일방통행을 거꾸로 가는 것은 자료가 빠진 데가 아니면 고르지 않게 한다. */
const WRONG_WAY = 8;
/** 정류장에서 1m 떨어진 길을 고르는 것은 이만큼(m) 더 가는 것과 같다. */
const OFF_TRACK = 2;
/** 이보다 돌아가야 하면 길이 이어져 있지 않은 것으로 본다. */
const farthest = (straight: number) => straight * 3 + 1500;
/** 이어지지 않는 것은 이만큼(m) 도는 것보다 나쁘다. */
const BROKEN = 5000;
/** 앞뒤 정류장이 고른 자리에 맞춰 다시 고르는 횟수 */
const ROUNDS = 4;

export type Pair = readonly [from: number, to: number];

/** 어떤 차가 정류장에 서는지 */
interface Stopping {
  /** 정류장에서 이만큼(m) 안의 길에 선다. */
  reach: number;
  /** 가까운 것부터 이만큼만 견준다. 갈림길 옆이면 한 도로도 여러 토막이다. */
  choices: number;
  /** 정류장에서 이만큼(m) 안의 옆 선로로 옮겨 탈 수 있다. */
  hop: number;
}

export const BUS: Stopping = { reach: 60, choices: 8, hop: 0 };
/** 역의 자리는 승강장 가운데가 아니기도 하다. 두 줄로 놓인 철길은 자료에서 한 줄씩 끊긴 데가 있어 역에서 옆줄로 넘어간다. */
export const TRAIN: Stopping = { reach: 250, choices: 30, hop: 30 };
/** 옆 선로로 1m 옮기는 것은 이만큼(m) 더 가는 것과 같다. */
const HOP = 4;

/** 원래 선에서 이만큼(m) 벗어나지 않는 점은 지운다. */
const TOLERANCE = 3;

/** 시각표에서 이웃한 정류장 사이마다 차가 지나는 선. 떠나는 정류장의 번호 순서로 놓는다. */
export function buildShapes(file: StopsFile, timetables: readonly TimetableFile[], streetsDir: string, tracks: TracksFile): Shape[] {
  const stops = readStops(file);
  const runs = timetables.flatMap(({ timetables, frequencies }) => [...timetables, ...frequencies]).map((pattern) => fromDeltas(pattern.stops));
  const links = new Map(runs.flatMap((run) => run.slice(1).map((to, i): [number, Pair] => [run[i] * stops.count + to, [run[i], to]])));
  const pairs = [...links].sort(([a], [b]) => a - b).map(([, pair]) => pair);
  const [trains, buses] = [true, false].map((isTrain) => pairs.filter(([from]) => from < stops.stationLines.length === isTrain));
  const placeOf = (stop: number) => pointOf(stops, stop);
  const paths = [
    ...traceShapes(new TrackGraph(readRailways(tracks)), placeOf, trains, TRAIN),
    ...traceShapes(new TrackGraph(readRoads(streetsDir, tracks)), placeOf, buses, BUS)
  ];
  return [...trains, ...buses].map(([from, to], i) => ({ from, to, path: simplify(paths[i], TOLERANCE) }));
}

function readRoads(streetsDir: string, { oneways, highways }: TracksFile): Track[] {
  const roads: Track[] = [];
  for (const file of readdirSync(streetsDir)) {
    const name = file.replace(".json", "");
    const [column, row] = name.split("_").map(Number);
    const { ways }: StreetTile = JSON.parse(readFileSync(join(streetsDir, file), "utf8"));
    const isOneway = new Set(fromDeltas(oneways[name] ?? []));
    ways.forEach(([kind, , ...line], i) => {
      const along = COST[wayKinds[kind]];
      if (along) roads.push({ path: unpack(line, column, row), along, against: isOneway.has(i) ? WRONG_WAY : along });
    });
  }
  for (const [isOneway, ...line] of highways) roads.push({ path: unpackTrack(line), along: 1, against: isOneway ? WRONG_WAY : 1 });
  return roads;
}

const readRailways = ({ railways }: TracksFile): Track[] =>
  railways.map((line) => ({ path: unpackTrack(line), along: 1, against: 1 }));

/** 짝마다 지나는 선. 한 정류장은 늘 같은 자리에 서므로 앞뒤 짝의 선이 이어진다. 길을 못 찾은 짝은 곧게 잇는다. */
export function traceShapes(graph: TrackGraph, placeOf: (stop: number) => Point, pairs: readonly Pair[], { reach, choices, hop }: Stopping): Point[][] {
  const footholds = new Map<number, Foothold[]>();
  for (const stop of new Set(pairs.flat())) footholds.set(stop, graph.near(placeOf(stop), reach).slice(0, choices));

  /** 짝마다, 앞 정류장의 자리와 뒤 정류장의 자리를 잇는 데 드는 힘 */
  const costs = new Map<Pair, number[][]>();
  for (const pair of pairs) {
    const [starts, goals] = pair.map((stop) => footholds.get(stop)!);
    if (starts.length === 0 || goals.length === 0) continue;
    const straight = distance(placeOf(pair[0]), placeOf(pair[1]));
    // 멀리 가는 버스는 어느 자리에 서든 비슷하게 가는데, 재는 데는 가장 오래 걸린다.
    const isFar = hop === 0 && straight > BROKEN;
    costs.set(pair, starts.map((start) => (isFar ? goals.map(() => 0) : graph.measure(start, goals, farthest(straight)))));
  }

  /** 두 자리에서 옆으로 옮겨 탈 수 있는 자리까지 넣어 가장 나은 짝 */
  const bestOf = ([from, to]: Pair, start: number, end: number, costsOf: number[][]) => {
    const [starts, ends] = [footholds.get(from)!, footholds.get(to)!];
    let best = { cost: costsOf[start][end], start, end };
    if (hop === 0) return best;
    starts.forEach(({ point: a }, i) => {
      const aside = distance(a, starts[start].point);
      if (aside > hop) return;
      ends.forEach(({ point: b }, j) => {
        const across = distance(b, ends[end].point);
        const cost = costsOf[i][j] + (aside + across) * HOP;
        if (across <= hop && cost < best.cost) best = { cost, start: i, end: j };
      });
    });
    return best;
  };
  const between = new Map(
    [...costs].map(([pair, rows]) => [pair, rows.map((row, i) => row.map((_, j) => Math.min(bestOf(pair, i, j, rows).cost, BROKEN)))])
  );
  const chosen = choose(footholds, pairs, between);

  return pairs.map((pair) => {
    const [from, to] = pair;
    const [start, end] = [chosen.get(from), chosen.get(to)];
    const straight = (stop: number, choice?: number) => (choice === undefined ? placeOf(stop) : footholds.get(stop)![choice].point);
    if (start === undefined || end === undefined) return [straight(from, start), straight(to, end)];
    const best = bestOf(pair, start, end, costs.get(pair)!);
    const [a, b] = [footholds.get(from)![best.start], footholds.get(to)![best.end]];
    return graph.trace(a, b, farthest(distance(a.point, b.point))) ?? [a.point, b.point];
  });
}

/** 정류장마다 몇째 자리에 서는지. 앞뒤 정류장과 가장 덜 돌아 이어지는 데를 고른다. */
function choose(
  footholds: ReadonlyMap<number, readonly Foothold[]>,
  pairs: readonly Pair[],
  costs: ReadonlyMap<Pair, readonly number[][]>
): Map<number, number> {
  const touching = Map.groupBy(
    pairs.flatMap((pair) => pair.map((stop, side) => ({ stop, other: pair[1 - side], pair, isFrom: side === 0 }))),
    ({ stop }) => stop
  );
  const chosen = new Map<number, number>();
  const pick = (stop: number, options: readonly Foothold[]): number => {
    const all = options.map(({ away }, mine) =>
      touching.get(stop)!.reduce((sum, { other, pair, isFrom }) => {
        const all = costs.get(pair);
        if (!all) return sum;
        const cost = (theirs: number) => all[isFrom ? mine : theirs][isFrom ? theirs : mine];
        const others = footholds.get(other)!;
        const picked = chosen.get(other);
        // 이웃이 아직 안 골랐으면 이웃에게 가장 좋은 자리로 친다.
        return sum + (picked === undefined ? Math.min(...others.map((their, theirs) => cost(theirs) + their.away * OFF_TRACK)) : cost(picked));
      }, away * OFF_TRACK)
    );
    return all.indexOf(Math.min(...all));
  };
  const standing = [...footholds].filter(([, options]) => options.length > 0);
  const first = standing.map(([stop, options]) => [stop, pick(stop, options)] as const);
  for (const [stop, choice] of first) chosen.set(stop, choice);
  for (let round = 1; round < ROUNDS; round++) for (const [stop, options] of standing) chosen.set(stop, pick(stop, options));
  return chosen;
}
