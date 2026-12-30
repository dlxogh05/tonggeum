import type { Point } from "../network/geo.ts";
import { pointOf, spotKey, type Stops, type Stroll } from "../network/network.ts";
import { exitsOf } from "./exits.ts";
import { StreetGraph } from "./graph.ts";
import { loadStreets, type PlacedTile } from "./tiles.ts";

/** 직선으로 이 안의 정류장까지 잰다. 뛰어가거나 집까지 걸을 만한 가장 먼 거리다. */
const REACH = 1500;
/** 이보다 돌아가야 하면(m) 걸어갈 수 없는 곳으로 친다. 45분쯤 걸린다. */
const FARTHEST = 3500;
/** 역 이름으로 고른 곳처럼 역의 가운데에서 이만큼(m) 안이면 그 역에 있는 것이다. */
const AT_STATION = 50;
/** 조금 돌아가는 길까지 들도록 이만큼 넓게 받는다. */
const MARGIN = 200;

/** from에서 가까운 정류장과 others까지 골목을 따라 잰다. 둘레에 길 자료가 없으면 null */
export async function measureStrolls(
  stops: Stops,
  from: Point,
  others: readonly Point[]
): Promise<Map<number | string, Stroll | null> | null> {
  const corners = [-REACH, REACH].map((away) => ({ x: from.x + away, y: from.y + away }));
  const tiles = await loadStreets(corners, MARGIN);
  const near = stops.grid.within(from, REACH);
  const graph = graphOf(tiles);
  const doors = [...near.map((stop) => doorsOf(tiles, stops, stop)), ...others.map((place) => [place])];
  const found = graph.measure(startsOf(tiles, stops, from), doors, FARTHEST);
  if (found.every((stroll) => stroll === null)) return null;
  for (const station of stationsAt(stops, from)) found[near.indexOf(station)] = { meters: 0, signals: 0 };
  return new Map([...near, ...others.map(spotKey)].map((spot, i) => [spot, found[i]]));
}

export function graphOf(tiles: readonly PlacedTile[]): StreetGraph {
  const graph = new StreetGraph();
  for (const { tile, column, row } of tiles) graph.add(tile, column, row);
  return graph;
}

/** 걷는 길을 지도에 그릴 선. 이어진 길이 없으면 null */
export async function traceStroll(stops: Stops, from: number | Point, to: number | Point): Promise<Point[] | null> {
  const ends = [pointOf(stops, from), pointOf(stops, to)];
  const tiles = await loadStreets(ends);
  const goals = startsOf(tiles, stops, to).map((place) => ({ id: null, place }));
  const found = graphOf(tiles).find(startsOf(tiles, stops, from), goals);
  return found && [ends[0], ...found.path, ends[1]];
}

const stationsAt = (stops: Stops, place: Point) =>
  stops.grid.within(place, AT_STATION).filter((stop) => stop < stops.stationLines.length);

/** 나서는 자리. 철길 한가운데에서 나설 수는 없으니, 역에 있으면 그 출구들이다. */
export function startsOf(tiles: readonly PlacedTile[], stops: Stops, from: number | Point): Point[] {
  if (typeof from === "number") return doorsOf(tiles, stops, from);
  const stations = stationsAt(stops, from);
  return stations.length > 0 ? stations.flatMap((station) => doorsOf(tiles, stops, station)) : [from];
}

/** 걸어서 들어가는 자리. 역은 출구마다, 정류장은 한 곳이다. */
export function doorsOf(tiles: readonly PlacedTile[], stops: Stops, stop: number): Point[] {
  const exits = stop < stops.stationLines.length ? exitsOf(tiles, stops, stop).map(({ place }) => place) : [];
  return exits.length > 0 ? exits : [pointOf(stops, stop)];
}
