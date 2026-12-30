import { toDeltas } from "../../src/network/format.ts";
import { distance, type Point } from "../../src/network/geo.ts";
import { CELL, cellOf, tileName, UNIT, wayKinds, type PackedLine, type StreetTile, type WayKind } from "../../src/streets/format.ts";
import type { Extract, OsmWay, Tags } from "./osmExtract.ts";
import { packTrack, type TracksFile } from "./tracks.ts";

/** 원래 선에서 이만큼(m) 벗어나지 않는 점은 지운다. */
const STREET_TOLERANCE = 1;
const BUILDING_TOLERANCE = 0.8;
const GREEN_TOLERANCE = 4;
/** 이보다 작은 것(㎡)은 그리지 않는다. */
const MIN_BUILDING = 25;
const MIN_GREEN = 400;
const NAME_LENGTH = 16;

const KIND_OF_HIGHWAY: Record<string, WayKind> = {
  motorway: "자동차만",
  motorway_link: "자동차만",
  busway: "자동차만",
  trunk: "큰길",
  trunk_link: "큰길",
  primary: "큰길",
  primary_link: "큰길",
  secondary: "큰길",
  secondary_link: "큰길",
  tertiary: "찻길",
  tertiary_link: "찻길",
  unclassified: "찻길",
  residential: "골목",
  living_street: "골목",
  service: "골목",
  road: "골목",
  footway: "보행로",
  pedestrian: "보행로",
  path: "보행로",
  cycleway: "보행로",
  track: "보행로",
  steps: "계단"
};
/** 정류장 없이 멀리 가는 버스가 다니는 길 */
const FAST = ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"];
const RAILWAYS = ["subway", "rail", "light_rail", "monorail"];
const SIDINGS = ["yard", "spur", "siding"];
const FOOT_ALLOWED = ["yes", "designated", "permissive", "destination"];
const CLOSED = ["no", "private"];
const GREENS = { leisure: ["park", "garden", "golf_course", "playground"], landuse: ["grass", "forest", "village_green", "cemetery"], natural: ["wood", "scrub", "grassland"] };

/** 길을 찾을 때 눈에 띄는 것부터. 자리가 모자라면 앞의 것만 보인다. */
const SPOTS: ((tags: Tags) => boolean)[] = [
  ({ amenity, tourism }) => ["hospital", "police", "school", "university", "townhall", "library", "theatre", "cinema", "post_office", "fire_station", "marketplace"].includes(amenity) || ["hotel", "museum"].includes(tourism),
  ({ amenity, shop }) => ["convenience", "supermarket", "mall", "department_store"].includes(shop) || ["bank", "pharmacy", "fuel"].includes(amenity),
  ({ building }) => Boolean(building),
  ({ amenity, shop }) => ["cafe", "fast_food", "place_of_worship"].includes(amenity) || shop === "bakery",
  ({ amenity }) => ["restaurant", "bar", "pub"].includes(amenity)
];

export const wantsWay = (tags: Tags): boolean =>
  kindOf(tags) !== null || Boolean(tags.building) || tags.natural === "water" || isGreen(tags) || isRailway(tags);
export const wantsNode = (tags: Tags): boolean =>
  tags.railway === "subway_entrance" || tags.highway === "crossing" || (Boolean(tags.name) && SPOTS.some((isKind) => isKind(tags)));

/** 정류장이 하나라도 있는 칸과 그 둘레의 칸을 만든다. 차가 지나는 선을 이을 때 쓸 것도 함께 모은다. */
export function buildStreets({ nodes, ways, placeOf }: Extract, stops: readonly Point[]): { tiles: Map<string, StreetTile>; tracks: TracksFile } {
  const tiles = new Map<string, Draft>();
  for (const { x, y } of stops) {
    for (let column = cellOf(x) - 1; column <= cellOf(x) + 1; column++) {
      for (let row = cellOf(y) - 1; row <= cellOf(y) + 1; row++) {
        const name = tileName(column, row);
        if (!tiles.has(name)) tiles.set(name, new Draft({ x: column * CELL, y: row * CELL }));
      }
    }
  }
  const tileAt = ({ x, y }: Point) => tiles.get(tileName(cellOf(x), cellOf(y)));

  const streets = ways.filter(({ tags }) => kindOf(tags) !== null);
  const hasSignal = (node: number) => isSignal(nodes.get(node)?.tags);
  const junctions = findJunctions(streets);
  const tracks: TracksFile = { oneways: {}, highways: [], railways: [] };
  for (const { tags, nodes: path } of streets) {
    const isSignalled = isSignal(tags) || path.some(hasSignal);
    const kind = kindOf(tags)!;
    const drawn = kind === "횡단보도" && isSignalled ? "신호등 횡단보도" : kind;
    for (const piece of splitAt(path, junctions)) {
      const line = simplify(piece.map(placeOf), STREET_TOLERANCE);
      const tile = tileAt(line[0]);
      tile?.addWay(drawn, tags.name, line, isOneway(tags));
      // 정류장이 없는 외딴 데를 지나는 고속도로는 칸이 없다.
      if (!tile && FAST.includes(tags.highway)) tracks.highways.push([isOneway(tags) ? 1 : 0, ...packTrack(line)]);
    }
  }
  const railways = ways.filter(({ tags }) => isRailway(tags));
  const switches = findJunctions(railways);
  for (const { nodes: path } of railways) {
    for (const piece of splitAt(path, switches)) tracks.railways.push(packTrack(simplify(piece.map(placeOf), STREET_TOLERANCE)));
  }

  for (const { tags, nodes: path } of ways) {
    const isWater = tags.natural === "water";
    if (kindOf(tags) !== null || path[0] !== path.at(-1) || !(tags.building || isWater || isGreen(tags))) continue;
    const ring = path.map(placeOf);
    if (tags.building) {
      if (areaOf(ring) < MIN_BUILDING) continue;
      const tile = tileAt(ring[0]);
      tile?.buildings.push(tile.pack(simplify(ring, BUILDING_TOLERANCE)));
      if (tags.name) tileAt(centerOf(ring))?.addSpot(tags, centerOf(ring));
    } else if (areaOf(ring) >= MIN_GREEN) {
      const outline = simplify(ring, GREEN_TOLERANCE);
      for (const [column, row] of cellsUnder(outline)) {
        const tile = tiles.get(tileName(column, row));
        const inside = tile && clip(outline, tile.origin);
        if (inside && inside.length > 2) (isWater ? tile.waters : tile.greens).push(tile.pack(inside));
      }
    }
  }

  for (const { place, tags } of nodes.values()) {
    if (tags.railway === "subway_entrance" && tags.ref) tileAt(place)?.addExit(place, tags.ref);
    else if (tags.name) tileAt(place)?.addSpot(tags, place);
  }
  const filled = [...tiles].filter(([, tile]) => tile.ways.length > 0);
  for (const [name, { oneways }] of filled) if (oneways.length > 0) tracks.oneways[name] = toDeltas(oneways);
  return { tiles: new Map(filled.map(([name, tile]) => [name, tile.finish()])), tracks };
}

/** 만들고 있는 한 칸 */
class Draft {
  readonly origin: Point;
  readonly ways: number[][] = [];
  /** 그은 쪽으로만 다니는 길. ways에서의 순번 */
  readonly oneways: number[] = [];
  readonly buildings: PackedLine[] = [];
  readonly greens: PackedLine[] = [];
  readonly waters: PackedLine[] = [];
  private readonly names = new Map<string, number>();
  private readonly exits: StreetTile["exits"] = [];
  private readonly spots: { rank: number; spot: StreetTile["spots"][number] }[] = [];

  constructor(origin: Point) {
    this.origin = origin;
  }

  addWay(kind: WayKind, name: string | undefined, line: Point[], isOneway: boolean) {
    if (isOneway) this.oneways.push(this.ways.length);
    if (name && !this.names.has(name)) this.names.set(name, this.names.size);
    this.ways.push([wayKinds.indexOf(kind), name ? this.names.get(name)! : -1, ...this.pack(line)]);
  }

  addExit(place: Point, ref: string) {
    this.exits.push([...this.locate(place), ref]);
  }

  addSpot(tags: Tags, place: Point) {
    const rank = SPOTS.findIndex((isKind) => isKind(tags));
    if (rank >= 0 && tags.name.length <= NAME_LENGTH) this.spots.push({ rank, spot: [...this.locate(place), tags.name] });
  }

  pack(line: Point[]): PackedLine {
    let [beforeX, beforeY] = [0, 0];
    return line.flatMap((point) => {
      const [x, y] = this.locate(point);
      const step = [x - beforeX, y - beforeY];
      [beforeX, beforeY] = [x, y];
      return step;
    });
  }

  private locate({ x, y }: Point): [number, number] {
    return [Math.round((x - this.origin.x) / UNIT), Math.round((y - this.origin.y) / UNIT)];
  }

  finish(): StreetTile {
    const { ways, buildings, greens, waters, exits } = this;
    const spots = this.spots.sort((a, b) => a.rank - b.rank).map(({ spot }) => spot);
    return { names: [...this.names.keys()], ways, buildings, greens, waters, exits, spots };
  }
}

/** 걷거나 그릴 길이면 그 종류 */
function kindOf(tags: Tags): WayKind | null {
  const { highway, foot, access, footway, area } = tags;
  const kind = KIND_OF_HIGHWAY[highway];
  if (!kind || area === "yes" || tags.indoor === "yes") return null;
  const isAllowed = FOOT_ALLOWED.includes(foot);
  if (kind === "자동차만" || foot === "no" || tags.motorroad === "yes") return isAllowed ? "큰길" : kind === "보행로" || kind === "계단" ? null : "자동차만";
  if (CLOSED.includes(access) && !isAllowed) return "사유지 길";
  return footway === "crossing" || tags.path === "crossing" || tags.cycleway === "crossing" ? "횡단보도" : kind;
}

/** 거꾸로 그은 일방통행(-1)은 드물어서 두 쪽으로 다닌다고 둔다. */
const isOneway = (tags: Tags): boolean =>
  (tags.oneway === "yes" || (tags.oneway === undefined && (tags.highway === "motorway" || tags.junction === "roundabout"))) &&
  tags["oneway:bus"] !== "no" &&
  tags["oneway:psv"] !== "no";
/** 손님을 태운 열차가 다니는 철길 */
const isRailway = ({ railway, service, usage }: Tags): boolean =>
  RAILWAYS.includes(railway) && !SIDINGS.includes(service) && usage !== "industrial" && usage !== "military";

const isSignal = (tags?: Tags): boolean =>
  tags !== undefined && (Boolean(tags.crossing?.includes("traffic_signals")) || tags["crossing:signals"] === "yes" || tags.crossing === "pedestrian_signals");
const isGreen = (tags: Tags): boolean => Object.entries(GREENS).some(([key, values]) => values.includes(tags[key]));

/** 길이 만나거나 끝나는 점 */
function findJunctions(streets: readonly OsmWay[]): Set<number> {
  const seen = new Set<number>();
  const junctions = new Set<number>();
  for (const { nodes } of streets) {
    junctions.add(nodes[0]).add(nodes.at(-1)!);
    for (const node of nodes) (seen.has(node) ? junctions : seen).add(node);
  }
  return junctions;
}

function splitAt(path: number[], junctions: Set<number>): number[][] {
  const pieces: number[][] = [];
  let start = 0;
  for (let i = 1; i < path.length; i++) {
    if (!junctions.has(path[i])) continue;
    pieces.push(path.slice(start, i + 1));
    start = i;
  }
  return pieces;
}

function areaOf(ring: Point[]): number {
  let doubled = 0;
  for (let i = 1; i < ring.length; i++) doubled += ring[i - 1].x * ring[i].y - ring[i].x * ring[i - 1].y;
  return Math.abs(doubled) / 2;
}

const centerOf = (ring: Point[]): Point => ({
  x: ring.reduce((sum, { x }) => sum + x, 0) / ring.length,
  y: ring.reduce((sum, { y }) => sum + y, 0) / ring.length
});

function* cellsUnder(ring: Point[]): Generator<[number, number]> {
  const columns = ring.map(({ x }) => cellOf(x));
  const rows = ring.map(({ y }) => cellOf(y));
  for (let column = Math.min(...columns); column <= Math.max(...columns); column++) {
    for (let row = Math.min(...rows); row <= Math.max(...rows); row++) yield [column, row];
  }
}

/** 면에서 한 칸 안에 드는 부분. 네 변을 차례로 잘라 낸다(서덜랜드-호지먼). */
function clip(ring: Point[], { x: west, y: south }: Point): Point[] {
  const sides = [
    { axis: "x", limit: west, keeps: 1 },
    { axis: "x", limit: west + CELL, keeps: -1 },
    { axis: "y", limit: south, keeps: 1 },
    { axis: "y", limit: south + CELL, keeps: -1 }
  ] as const;
  return sides.reduce<Point[]>((points, { axis, limit, keeps }) => {
    const depth = (point: Point) => (point[axis] - limit) * keeps;
    return points.flatMap((point, i) => {
      const before = points.at(i - 1)!;
      const isIn = depth(point) >= 0;
      if (isIn === depth(before) >= 0) return isIn ? [point] : [];
      const share = depth(before) / (depth(before) - depth(point));
      const edge = { x: before.x + (point.x - before.x) * share, y: before.y + (point.y - before.y) * share };
      return isIn ? [edge, point] : [edge];
    });
  }, ring);
}

/** 더글러스-포이커 */
export function simplify(line: Point[], tolerance: number): Point[] {
  if (line.length < 3) return line;
  const [first, last] = [line[0], line.at(-1)!];
  let furthest = 0;
  let gap = tolerance;
  for (let i = 1; i < line.length - 1; i++) {
    const away = distanceToSegment(line[i], first, last);
    if (away <= gap) continue;
    gap = away;
    furthest = i;
  }
  if (furthest === 0) return [first, last];
  return [...simplify(line.slice(0, furthest + 1), tolerance).slice(0, -1), ...simplify(line.slice(furthest), tolerance)];
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const length = distance(a, b);
  if (length === 0) return distance(point, a);
  const along = ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / length ** 2;
  const share = Math.min(Math.max(along, 0), 1);
  return distance(point, { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share });
}
