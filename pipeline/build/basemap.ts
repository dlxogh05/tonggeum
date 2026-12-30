import type { BasemapFile } from "../../src/network/format.ts";
import { distance, toPlane, type Point } from "../../src/network/geo.ts";
import { CAPITAL_AREA, readOsm, type OsmElement } from "../collect/openStreetMap.ts";
import { simplify } from "./streets.ts";

/** 원래 선에서 이만큼 벗어나지 않는 점은 지운다. */
const TOLERANCE_METERS = 15;
/** 철길은 확대해서 볼 때 골목 지도의 자리와 맞아야 한다. */
const RAILWAY_TOLERANCE = 3;
/** 지도에서 보이지 않을 만큼 작은 웅덩이와 섬 */
const MIN_RIVER_AREA = 150_000;
const MIN_ISLAND_AREA = 100_000;

type Line = Point[];

export async function buildBasemap(osmDir: string, railways: readonly Line[]): Promise<BasemapFile> {
  const water = await readOsm(osmDir, "water");
  const coastline = await readOsm(osmDir, "coastline");
  const rivers = water.flatMap((element) => joinLines(linesOf(element))).filter((ring) => areaOf(ring) >= MIN_RIVER_AREA);
  return {
    sea: traceSea(joinLines(coastline.flatMap(linesOf))).map((line) => encodeLine(line)),
    rivers: rivers.map((line) => encodeLine(line)),
    railways: railways.map((line) => encodeLine(line, RAILWAY_TOLERANCE))
  };
}

function linesOf(element: OsmElement): Line[] {
  const pieces = element.geometry ? [element.geometry] : (element.members ?? []).map((member) => member.geometry ?? []);
  return pieces.filter((piece) => piece.length > 1).map((piece) => piece.map(toPlane));
}

/** 끝점이 같은 선들을 이어 붙인다. */
function joinLines(lines: Line[]): Line[] {
  const keyOf = ({ x, y }: Point) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  const joined: Line[] = [];
  const byEnd = new Map<string, Line>();
  const byStart = new Map<string, Line>();
  for (const line of lines) {
    let merged = line;
    const before = byEnd.get(keyOf(merged[0]));
    if (before && before !== merged) {
      byStart.delete(keyOf(before[0]));
      byEnd.delete(keyOf(before.at(-1)!));
      merged = [...before, ...merged.slice(1)];
    }
    const after = byStart.get(keyOf(merged.at(-1)!));
    if (after) {
      byStart.delete(keyOf(after[0]));
      byEnd.delete(keyOf(after.at(-1)!));
      merged = [...merged, ...after.slice(1)];
    }
    if (keyOf(merged[0]) === keyOf(merged.at(-1)!)) joined.push(merged);
    else {
      byStart.set(keyOf(merged[0]), merged);
      byEnd.set(keyOf(merged.at(-1)!), merged);
    }
  }
  return [...joined, ...byStart.values()];
}

/**
 * 해안선을 이어 바다의 테두리를 만든다.
 * OSM의 해안선은 늘 오른쪽이 바다다. 지도 끝에서 끊긴 선은 가장자리를 시계 방향으로 따라가 다음 선에 잇는다.
 */
function traceSea(coastlines: Line[]): Line[] {
  const [south, west, north, east] = CAPITAL_AREA;
  const min = toPlane({ lat: south, lon: west });
  const max = toPlane({ lat: north, lon: east });
  const edge = new MapEdge(min, max);

  const isClosed = (line: Line) => distance(line[0], line.at(-1)!) < 1;
  const islands = coastlines.filter((line) => isClosed(line) && areaOf(line) >= MIN_ISLAND_AREA && line.every(edge.contains));
  const shores = coastlines.filter((line) => !isClosed(line)).flatMap(edge.clip);

  const sea: Line[] = [];
  const left = new Set(shores);
  while (left.size > 0) {
    const [first] = left;
    const ring: Line = [];
    let shore = first;
    do {
      left.delete(shore);
      ring.push(...shore);
      const from = edge.positionOf(shore.at(-1)!);
      const candidates = [first, ...left];
      const next = candidates.reduce((nearest, candidate) =>
        edge.clockwise(from, edge.positionOf(candidate[0])) < edge.clockwise(from, edge.positionOf(nearest[0])) ? candidate : nearest
      );
      ring.push(...edge.cornersBetween(from, edge.positionOf(next[0])));
      shore = next;
    } while (shore !== first);
    sea.push(ring);
  }
  return [...sea, ...islands];
}

/** 지도의 네모난 가장자리. 북서쪽 모서리에서 시계 방향으로 잰 거리로 위치를 나타낸다. */
class MapEdge {
  private readonly min: Point;
  private readonly max: Point;
  private readonly width: number;
  private readonly height: number;

  constructor(min: Point, max: Point) {
    this.min = min;
    this.max = max;
    this.width = max.x - min.x;
    this.height = max.y - min.y;
  }

  contains = ({ x, y }: Point): boolean => x >= this.min.x && x <= this.max.x && y >= this.min.y && y <= this.max.y;

  /** 선에서 지도 안쪽에 있는 부분만 남긴다. */
  clip = (line: Line): Line[] => {
    const inside: Line[] = [];
    let current: Line | null = null;
    line.forEach((point, i) => {
      const isInside = this.contains(point);
      if (isInside) {
        current ??= i > 0 ? [this.crossing(point, line[i - 1])] : [];
        current.push(point);
      } else if (current) {
        current.push(this.crossing(line[i - 1], point));
        inside.push(current);
        current = null;
      }
    });
    return current ? [...inside, current] : inside;
  };

  /** 안쪽 점에서 바깥 점으로 갈 때 가장자리를 지나는 곳 */
  private crossing(inner: Point, outer: Point): Point {
    const ratio = (from: number, to: number, min: number, max: number) =>
      to < min ? (min - from) / (to - from) : to > max ? (max - from) / (to - from) : 1;
    const t = Math.min(
      ratio(inner.x, outer.x, this.min.x, this.max.x),
      ratio(inner.y, outer.y, this.min.y, this.max.y)
    );
    return { x: inner.x + (outer.x - inner.x) * t, y: inner.y + (outer.y - inner.y) * t };
  }

  positionOf({ x, y }: Point): number {
    const sides = [
      { off: Math.abs(y - this.max.y), position: x - this.min.x },
      { off: Math.abs(x - this.max.x), position: this.width + (this.max.y - y) },
      { off: Math.abs(y - this.min.y), position: this.width + this.height + (this.max.x - x) },
      { off: Math.abs(x - this.min.x), position: 2 * this.width + this.height + (y - this.min.y) }
    ];
    return sides.reduce((nearest, side) => (side.off < nearest.off ? side : nearest)).position;
  }

  clockwise(from: number, to: number): number {
    const around = 2 * (this.width + this.height);
    return (to - from + around) % around;
  }

  cornersBetween(from: number, to: number): Point[] {
    const corners = [
      { position: this.width, point: this.max },
      { position: this.width + this.height, point: { x: this.max.x, y: this.min.y } },
      { position: 2 * this.width + this.height, point: this.min },
      { position: 2 * (this.width + this.height), point: { x: this.min.x, y: this.max.y } }
    ];
    return corners
      .filter(({ position }) => this.clockwise(from, position) < this.clockwise(from, to))
      .sort((a, b) => this.clockwise(from, a.position) - this.clockwise(from, b.position))
      .map(({ point }) => point);
  }
}

function areaOf(ring: Line): number {
  let doubled = 0;
  for (let i = 0; i < ring.length; i++) {
    const next = ring[(i + 1) % ring.length];
    doubled += ring[i].x * next.y - next.x * ring[i].y;
  }
  return Math.abs(doubled) / 2;
}

function encodeLine(line: Line, tolerance = TOLERANCE_METERS): number[] {
  let previous = { x: 0, y: 0 };
  return simplify(line, tolerance).flatMap((point) => {
    const rounded = { x: Math.round(point.x), y: Math.round(point.y) };
    const step = [rounded.x - previous.x, rounded.y - previous.y];
    previous = rounded;
    return step;
  });
}
