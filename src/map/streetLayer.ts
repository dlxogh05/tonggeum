import { distance, type Point } from "../network/geo.ts";
import { wayKinds, type WayKind } from "../streets/format.ts";
import { unpack } from "../streets/graph.ts";
import type { PlacedTile } from "../streets/tiles.ts";
import { LetterWidths } from "./letterWidths.ts";
import type { Palette } from "./palette.ts";

/** 돌려 볼 수 있는 지도에서 보고 있는 자리 */
export interface View {
  center: Point;
  /** center가 놓일 화면의 자리(CSS 픽셀) */
  middle: Point;
  /** 1m가 화면에서 차지하는 픽셀 */
  zoom: number;
  /** 화면 위쪽이 가리키는 방향. 북쪽에서 시계 방향으로 잰 각(도) */
  heading: number;
  width: number;
  height: number;
}

export function project({ center, middle, zoom, heading }: View, place: Point): Point {
  const turn = (heading * Math.PI) / 180;
  const [east, north] = [(place.x - center.x) * zoom, (place.y - center.y) * zoom];
  return { x: middle.x + east * Math.cos(turn) - north * Math.sin(turn), y: middle.y - (east * Math.sin(turn) + north * Math.cos(turn)) };
}

/** 보이는 데만 그리려고 나눈 칸(m) */
const BLOCK = 500;
/** 폭(m)과 가장 가늘 때의 폭(픽셀). 뒤에 있을수록 위에 그린다. */
const STREETS: readonly { kinds: WayKind[]; meters: number; least: number; color: keyof Palette }[] = [
  { kinds: ["보행로", "계단", "사유지 길"], meters: 2.5, least: 1.25, color: "path" },
  { kinds: ["골목"], meters: 5, least: 1.5, color: "street" },
  { kinds: ["찻길"], meters: 9, least: 2, color: "street" },
  { kinds: ["큰길", "자동차만"], meters: 16, least: 3, color: "road" }
];
/** 횡단보도의 폭과 줄무늬(m) */
const CROSSING = { meters: 4, stripe: [0.6, 0.6] };
/** 이만큼 다가가야 보인다. */
const BUILDING_ZOOM = 0.35;
const CROSSING_ZOOM = 0.8;
const EXIT_ZOOM = 0.45;
const NAME_ZOOM = 0.7;
const SPOT_ZOOM = 1.1;
/** 이보다 짧은 길에는 이름을 적지 않는다. */
const NAMED_METERS = 45;
/** 글자 크기(픽셀) */
const TEXT = 12;

interface Block {
  corner: Point;
  buildings: Path2D;
  streets: Path2D[];
  crossings: Path2D;
}

interface Name {
  name: string;
  place: Point;
}

/** 골목과 건물, 횡단보도, 지하철 출구, 가게 이름 */
export class StreetLayer {
  private readonly blocks = new Map<string, Block>();
  private readonly greens = new Path2D();
  private readonly waters = new Path2D();
  private readonly signals: Point[] = [];
  private readonly exits: Name[] = [];
  private readonly streetNames: Name[] = [];
  private readonly spots: Name[] = [];
  private readonly letterWidths = new LetterWidths();

  constructor(tiles: readonly PlacedTile[]) {
    for (const { column, row, tile } of tiles) {
      const placed = (line: readonly number[]) => unpack(line, column, row);
      for (const line of tile.greens) trace(this.greens, placed(line));
      for (const line of tile.waters) trace(this.waters, placed(line));
      for (const line of tile.buildings) {
        const ring = placed(line);
        trace(this.blockAt(ring[0]).buildings, ring);
      }
      for (const [kindIndex, nameIndex, ...line] of tile.ways) {
        const path = placed(line);
        const kind = wayKinds[kindIndex];
        const block = this.blockAt(path[0]);
        const middle = middleOf(path);
        if (kind === "횡단보도" || kind === "신호등 횡단보도") {
          trace(block.crossings, path);
          if (kind === "신호등 횡단보도") this.signals.push(middle);
          continue;
        }
        trace(block.streets[STREETS.findIndex(({ kinds }) => kinds.includes(kind))], path);
        const name = tile.names[nameIndex];
        if (name && distance(path[0], path.at(-1)!) > NAMED_METERS) this.streetNames.push({ name, place: middle });
      }
      const pointsOf = (list: readonly [number, number, string][]) => list.map(([x, y, name]): Name => ({ name, place: placed([x, y])[0] }));
      this.exits.push(...pointsOf(tile.exits));
      this.spots.push(...pointsOf(tile.spots));
    }
  }

  drawGround(context: CanvasRenderingContext2D, view: View, palette: Palette): void {
    const { zoom } = view;
    context.save();
    context.fillStyle = palette.land;
    context.fillRect(0, 0, view.width, view.height);
    enter(context, view);
    context.fillStyle = palette.green;
    context.fill(this.greens);
    context.fillStyle = palette.water;
    context.fill(this.waters);
    const blocks = [...this.blocks.values()].filter(({ corner }) => isSeen(view, corner));
    if (zoom >= BUILDING_ZOOM) {
      context.fillStyle = palette.building;
      for (const { buildings } of blocks) context.fill(buildings);
    }
    context.lineCap = context.lineJoin = "round";
    STREETS.forEach(({ meters, least, color }, i) => {
      context.strokeStyle = palette[color];
      context.lineWidth = Math.max(meters, least / zoom);
      for (const { streets } of blocks) context.stroke(streets[i]);
    });
    if (zoom >= CROSSING_ZOOM) {
      context.lineCap = "butt";
      context.strokeStyle = palette.crossing;
      context.lineWidth = CROSSING.meters;
      context.setLineDash(CROSSING.stripe);
      for (const { crossings } of blocks) context.stroke(crossings);
    }
    context.restore();
  }

  /** 글자는 지도를 돌려도 바로 선다. 앞에 놓은 것과 겹치면 건너뛴다. */
  drawNames(context: CanvasRenderingContext2D, view: View, palette: Palette, taken: readonly Box[]): void {
    const { zoom } = view;
    const boxes = [...taken];
    const claim = (spot: Point, width: number, height: number): boolean => {
      const box = { left: spot.x - width / 2, right: spot.x + width / 2, top: spot.y - height / 2, bottom: spot.y + height / 2 };
      if (box.right < 0 || box.left > view.width || box.bottom < 0 || box.top > view.height) return false;
      if (boxes.some((other) => box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom)) return false;
      boxes.push(box);
      return true;
    };
    context.save();
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";

    if (zoom >= EXIT_ZOOM) {
      context.font = `700 ${TEXT}px ${palette.font}`;
      for (const { name, place } of this.exits) {
        const spot = project(view, place);
        const width = Math.max(this.letterWidths.of(context, name, TEXT) + 10, 20);
        if (!claim(spot, width, 20)) continue;
        context.beginPath();
        context.roundRect(spot.x - width / 2, spot.y - 10, width, 20, 5);
        context.fillStyle = palette.lamp;
        context.fill();
        context.fillStyle = palette.land;
        context.fillText(name, spot.x, spot.y + 0.5);
      }
    }
    if (zoom >= CROSSING_ZOOM) {
      for (const place of this.signals) {
        const spot = project(view, place);
        if (!claim(spot, 14, 14)) continue;
        context.beginPath();
        context.arc(spot.x, spot.y, 5, 0, Math.PI * 2);
        context.fillStyle = palette.amber;
        context.fill();
        context.lineWidth = 2;
        context.strokeStyle = palette.land;
        context.stroke();
      }
    }

    const write = (list: readonly Name[], font: string, color: string) => {
      context.font = font;
      context.lineWidth = 3.5;
      context.strokeStyle = palette.land;
      context.fillStyle = color;
      const written = new Set<string>();
      for (const { name, place } of list) {
        const spot = project(view, place);
        if (written.has(name) || spot.x < -60 || spot.x > view.width + 60 || spot.y < -20 || spot.y > view.height + 20) continue;
        if (!claim(spot, this.letterWidths.of(context, name, TEXT) + 14, 24)) continue;
        written.add(name);
        context.strokeText(name, spot.x, spot.y);
        context.fillText(name, spot.x, spot.y);
      }
    };
    if (zoom >= NAME_ZOOM) write(this.streetNames, `500 ${TEXT}px ${palette.font}`, palette.ink);
    if (zoom >= SPOT_ZOOM) write(this.spots, `400 ${TEXT}px ${palette.font}`, palette.dim);
    context.restore();
  }

  private blockAt({ x, y }: Point): Block {
    const [column, row] = [Math.floor(x / BLOCK), Math.floor(y / BLOCK)];
    const key = `${column},${row}`;
    let block = this.blocks.get(key);
    if (!block) {
      block = { corner: { x: column * BLOCK, y: row * BLOCK }, buildings: new Path2D(), streets: STREETS.map(() => new Path2D()), crossings: new Path2D() };
      this.blocks.set(key, block);
    }
    return block;
  }
}

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** 이제부터 수도권의 미터로 그린다. */
export function enter(context: CanvasRenderingContext2D, { center, middle, zoom, heading }: View): void {
  context.translate(middle.x, middle.y);
  context.rotate((-heading * Math.PI) / 180);
  context.scale(zoom, -zoom);
  context.translate(-center.x, -center.y);
}

/** 칸의 첫 점만 보고 나눠서, 칸 밖으로 뻗은 길까지 보이게 넉넉히 잡는다. */
function isSeen({ center, zoom, width, height }: View, corner: Point): boolean {
  const reach = Math.hypot(width, height) / zoom + BLOCK;
  return distance(center, { x: corner.x + BLOCK / 2, y: corner.y + BLOCK / 2 }) < reach;
}

function trace(path: Path2D, line: readonly Point[]): void {
  line.forEach(({ x, y }, i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
}

function middleOf(path: readonly Point[]): Point {
  const at = Math.floor((path.length - 1) / 2);
  return { x: (path[at].x + path[at + 1].x) / 2, y: (path[at].y + path[at + 1].y) / 2 };
}
