import { distance, type Point } from "../network/geo.ts";
import { lengthOf, slice } from "../streets/graph.ts";
import type { Palette } from "./palette.ts";

/** 타는 곳으로 다가오는 한 노선의 차들 */
export interface Fleet {
  /** 노선 이름과 색 */
  label: string;
  background: string;
  color: string;
  isTrain: boolean;
  /** 맨 앞의 차가 내가 탈 차인지. 그러면 타는 곳까지 선을 긋는다. */
  hasMine: boolean;
  /** 자리를 본 때. performance.now()와 견준다. */
  seenAt: number;
  /** 맨 앞에 앞세운 차가 온다. */
  vehicles: Vehicle[];
}

export interface Vehicle {
  id: string;
  place: Point;
  /** 앞으로 지나올 정류장. 맨 뒤가 타는 곳이다. */
  ahead: Point[];
  /** 자리를 본 때부터 타는 곳에 닿을 때까지(초). 모르면 null */
  seconds: number | null;
}

/** 지금 그릴 자리에 놓은 차. path의 맨 앞이 지금 있는 곳이고 맨 뒤가 타는 곳이다. */
interface Placed extends Omit<Fleet, "vehicles"> {
  vehicles: { id: string; path: Point[] }[];
}

/** 언제 닿을지 모르는 차는 정류장에 서는 시간까지 넣어 이 빠르기(m/s)로 간다고 본다. 서울 버스 20개 노선을 재니 시속 17km였다. */
const USUAL_SPEED = 4.7;
const FASTEST = 25;
/** 자리를 본 지 이만큼(초) 지나면 더 옮기지 않는다. */
const FORESEEN = 90;
/** 새로 본 자리가 어림과 다르면 이만큼 사이에 옮겨 간다. */
const DRIVE_MS = 1200;
/** 이만큼(m) 앞이 왼쪽이면 차도 왼쪽을 본다. */
const LOOK_AHEAD = 150;
/** 화면에서 이만큼(픽셀) 움직일 때마다 다시 그린다. */
const STEP = 0.4;
const PAUSE_MS = { least: 40, most: 2000 };

/** 실시간 자리는 몇십 초에 한 번 온다. 그사이에는 가던 빠르기로 옮겨 가며 그린다. */
export class Fleets {
  private fleets: readonly Fleet[] = [];
  /** 앞서 그리던 자리가 새로 본 자리에서 벗어난 만큼 */
  private shifts = new Map<string, Point>();
  private changedAt = -Infinity;

  change(fleets: readonly Fleet[], now: number): void {
    const drawn = new Map(this.placedAt(now).flatMap(({ vehicles }) => vehicles.map(({ id, path }) => [id, path[0]])));
    this.fleets = fleets;
    this.shifts = new Map();
    const shifts = this.placedAt(now).flatMap(({ vehicles }) =>
      vehicles.flatMap(({ id, path: [place] }): [string, Point][] => {
        const before = drawn.get(id);
        return before ? [[id, { x: before.x - place.x, y: before.y - place.y }]] : [];
      })
    );
    this.shifts = new Map(shifts);
    this.changedAt = now;
  }

  placedAt(now: number): Placed[] {
    const progress = Math.min((now - this.changedAt) / DRIVE_MS, 1);
    const rest = (1 - progress) ** 3;
    return this.fleets.map((fleet) => ({
      ...fleet,
      vehicles: fleet.vehicles.map((vehicle) => {
        const [place, ...ahead] = moveOn(vehicle, Math.min((now - fleet.seenAt) / 1000, FORESEEN));
        const shift = this.shifts.get(vehicle.id) ?? { x: 0, y: 0 };
        return { id: vehicle.id, path: [{ x: place.x + shift.x * rest, y: place.y + shift.y * rest }, ...ahead] };
      })
    }));
  }

  /** 얼마 뒤에(ms) 다시 그려야 하는지. 그릴 차가 없으면 null */
  pauseAt(now: number, zoom: number): number | null {
    if (this.fleets.length === 0) return null;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return PAUSE_MS.most;
    if (now - this.changedAt < DRIVE_MS) return 0;
    return Math.min(Math.max((STEP / (USUAL_SPEED * zoom)) * 1000, PAUSE_MS.least), PAUSE_MS.most);
  }
}

/** elapsed초 뒤에 있을 곳과 거기부터 남은 길 */
function moveOn({ place, ahead, seconds }: Vehicle, elapsed: number): Point[] {
  const path = [place, ...ahead];
  const whole = lengthOf(path);
  const speed = seconds === null ? USUAL_SPEED : Math.min(whole / Math.max(seconds, 1), FASTEST);
  const gone = Math.min(Math.max(elapsed, 0) * speed, whole);
  return gone >= whole ? [path.at(-1)!] : slice(path, gone, whole);
}

/** 창과 바퀴가 있는 옆모습. 오른쪽을 보고 있고, 가로 40 세로 24 칸에 맞춰 그렸다. */
const SIZE = { width: 40, height: 24 };
const BUS = {
  body: new Path2D("M6 2.5h27.5a4 4 0 0 1 3.9 3.2l1.4 7.3v5.5a1.5 1.5 0 0 1-1.5 1.5H3.5A1.5 1.5 0 0 1 2 18.5V6.5a4 4 0 0 1 4-4Z"),
  windows: new Path2D("M5 5.5h6v5.5H5zM12.5 5.5h6v5.5h-6zM20 5.5h6v5.5h-6zM28 5.5h5.5a1 1 0 0 1 1 .8l1 4.7H28z"),
  wheels: [11, 30]
};
const TRAIN = {
  body: new Path2D("M4 3h24c5 0 8.5 5 10.5 10.5 1 3-.5 6-3.5 6H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"),
  windows: new Path2D("M5 6h5v5H5zM12 6h5v5h-5zM19 6h5v5h-5zM27 6h1.5c2.5 0 4.5 2.3 5.8 5H27z"),
  wheels: [8, 13, 25, 30]
};
/** 멀리서는 작게, 다가가면 크게 그린다. */
const SCALE = { least: 0.75, most: 1.15, from: 0.05, to: 1.5 };

const scaleAt = (zoom: number) => {
  const share = Math.log(zoom / SCALE.from) / Math.log(SCALE.to / SCALE.from);
  return SCALE.least + (SCALE.most - SCALE.least) * Math.min(Math.max(share, 0), 1);
};

export function drawFleets(
  context: CanvasRenderingContext2D,
  project: (place: Point) => Point,
  zoom: number,
  palette: Palette,
  fleets: readonly Placed[]
): void {
  const scale = scaleAt(zoom);
  context.save();
  context.lineCap = context.lineJoin = "round";
  for (const { background, hasMine, vehicles } of fleets) {
    if (!hasMine) continue;
    context.beginPath();
    for (const { x, y } of vehicles[0].path.map(project)) context.lineTo(x, y);
    context.strokeStyle = palette.land;
    context.lineWidth = 6;
    context.stroke();
    context.strokeStyle = background;
    context.lineWidth = 2.5;
    context.stroke();
  }
  // 앞세운 차가 다른 차에 가리지 않게 맨 나중에 그린다.
  for (const fleet of fleets) for (const { path } of fleet.vehicles.slice(1)) drawVehicle(context, project, scale, palette, fleet, path);
  for (const fleet of fleets) {
    const [{ path }] = fleet.vehicles;
    drawVehicle(context, project, scale, palette, fleet, path);
    drawLabel(context, project(path[0]), (SIZE.height / 2) * scale, palette, fleet);
  }
  context.restore();
}

function drawVehicle(
  context: CanvasRenderingContext2D,
  project: (place: Point) => Point,
  scale: number,
  palette: Palette,
  { background, isTrain }: Pick<Placed, "background" | "isTrain">,
  path: readonly Point[]
): void {
  const { x, y } = project(path[0]);
  // 굽은 길에서 자꾸 돌아서지 않게 조금 앞을 본다.
  const next = path.find((place) => distance(place, path[0]) > LOOK_AHEAD) ?? path.at(-1)!;
  const isLeftward = project(next).x < x;
  const { body, windows, wheels } = isTrain ? TRAIN : BUS;
  context.save();
  context.translate(x, y);
  context.scale(isLeftward ? -scale : scale, scale);
  context.translate(-SIZE.width / 2, -SIZE.height / 2);
  context.strokeStyle = palette.land;
  context.lineWidth = 4;
  context.stroke(body);
  context.fillStyle = background;
  context.fill(body);
  // 밤이라 창에 불이 켜져 있다.
  context.fillStyle = palette.lamp;
  context.fill(windows);
  for (const at of wheels) {
    context.beginPath();
    context.arc(at, 20, 3.2, 0, Math.PI * 2);
    context.fillStyle = palette.land;
    context.fill();
    context.beginPath();
    context.arc(at, 20, 1.7, 0, Math.PI * 2);
    context.fillStyle = palette.ink;
    context.fill();
  }
  context.beginPath();
  context.arc(36.5, 16, 1.5, 0, Math.PI * 2);
  context.fillStyle = palette.ink;
  context.fill();
  context.restore();
}

const LABEL_HEIGHT = 20;

/** 노선 이름은 차 위에 단다. */
function drawLabel(
  context: CanvasRenderingContext2D,
  { x, y }: Point,
  above: number,
  palette: Palette,
  { label, background, color }: Pick<Placed, "label" | "background" | "color">
): void {
  context.font = `700 12px ${palette.font}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const width = context.measureText(label).width + 14;
  const middle = y - above - LABEL_HEIGHT / 2 - 3;
  context.beginPath();
  context.roundRect(x - width / 2, middle - LABEL_HEIGHT / 2, width, LABEL_HEIGHT, 6);
  context.strokeStyle = palette.land;
  context.lineWidth = 4;
  context.stroke();
  context.fillStyle = background;
  context.fill();
  context.fillStyle = color;
  context.fillText(label, x, middle + 0.5);
}
