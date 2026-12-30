import type { Point } from "../network/geo.ts";
import { toScreen, type Camera, type Viewport } from "./camera.ts";
import type { Palette } from "./palette.ts";

/** 지도에 그리는 귀갓길 */
export interface Route {
  /** 카드에 펼쳐 둔 길인지. 나머지는 흐리게 그린다. */
  isChosen: boolean;
  legs: RouteLeg[];
}

/** 걷는 구간은 점선이다. */
export interface RouteLeg {
  mode: "walk" | "ride";
  path: Point[];
}

/** 타는 곳으로 다가오는 차들 */
export interface Fleet {
  /** 노선 이름과 색 */
  label: string;
  background: string;
  color: string;
  /** 앞세운 차가 앞으로 지나올 정류장. 맨 뒤가 타는 곳이다. */
  path: Point[];
  /** 맨 앞이 앞세운 차다. */
  vehicles: { id: string; place: Point }[];
}

/** 집과 차 모양 그림. 24×24 칸에 맞춰 그렸다. */
const HOUSE = new Path2D("M12 4.2 4.4 10.6V20h5.2v-5.4h4.8V20h5.2v-9.4z");
const VEHICLE = new Path2D(
  "M7 3h10a3 3 0 0 1 3 3v11.5a1.5 1.5 0 0 1-1.5 1.5V21h-3v-2h-7v2h-3v-2A1.5 1.5 0 0 1 4 17.5V6a3 3 0 0 1 3-3Z" +
    "M6.5 6.5V12h11V6.5ZM8 14.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Zm8 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z"
);
const HOME_RADIUS = 13;

export function drawRoute(
  context: CanvasRenderingContext2D,
  camera: Camera,
  viewport: Viewport,
  palette: Palette,
  { isChosen, legs }: Route
): void {
  const color = isChosen ? palette.exit : palette.exitDim;
  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const { mode, path } of legs) {
    context.beginPath();
    for (const place of path) {
      const { x, y } = toScreen(camera, viewport, place);
      context.lineTo(x, y);
    }
    context.setLineDash([]);
    context.strokeStyle = palette.land;
    context.lineWidth = 7;
    context.stroke();
    context.setLineDash(mode === "walk" ? [0.1, 7] : []);
    context.strokeStyle = color;
    context.lineWidth = 3.5;
    context.stroke();
  }

  context.setLineDash([]);
  for (const { mode, path } of legs) {
    if (mode === "walk") continue;
    for (const end of [path[0], path.at(-1)!]) {
      const { x, y } = toScreen(camera, viewport, end);
      context.beginPath();
      context.arc(x, y, 4.5, 0, Math.PI * 2);
      context.fillStyle = palette.land;
      context.fill();
      context.lineWidth = 2.5;
      context.stroke();
    }
  }
  context.restore();
}

/** 내 집은 비상구 표지처럼 초록 바탕에, 친구 집은 초록 테두리로 그린다. */
export function drawHome(context: CanvasRenderingContext2D, { x, y }: Point, isMine: boolean, palette: Palette): void {
  context.save();
  context.beginPath();
  context.arc(x, y, HOME_RADIUS + 3, 0, Math.PI * 2);
  context.fillStyle = palette.land;
  context.fill();
  context.beginPath();
  context.arc(x, y, isMine ? HOME_RADIUS : HOME_RADIUS - 1, 0, Math.PI * 2);
  context.fillStyle = context.strokeStyle = palette.exit;
  context.lineWidth = 2;
  if (isMine) context.fill();
  else context.stroke();
  context.translate(x - 9, y - 9.4);
  context.scale(0.75, 0.75);
  context.fillStyle = isMine ? palette.land : palette.exit;
  context.fill(HOUSE);
  context.restore();
}

export function drawPlace(context: CanvasRenderingContext2D, { x, y }: Point, palette: Palette): void {
  context.save();
  context.beginPath();
  context.arc(x, y, 13, 0, Math.PI * 2);
  context.fillStyle = palette.land;
  context.fill();
  context.beginPath();
  context.arc(x, y, 10, 0, Math.PI * 2);
  context.lineWidth = 2.5;
  context.strokeStyle = palette.ink;
  context.stroke();
  context.beginPath();
  context.arc(x, y, 4, 0, Math.PI * 2);
  context.fillStyle = palette.ink;
  context.fill();
  context.restore();
}

/** 귀갓길을 가고 있는 나 */
export function drawMe(context: CanvasRenderingContext2D, { x, y }: Point, palette: Palette): void {
  context.save();
  context.fillStyle = palette.exit;
  context.globalAlpha = 0.25;
  context.beginPath();
  context.arc(x, y, 20, 0, Math.PI * 2);
  context.fill();
  context.globalAlpha = 1;
  context.beginPath();
  context.arc(x, y, 9, 0, Math.PI * 2);
  context.fill();
  context.lineWidth = 3;
  context.strokeStyle = palette.ink;
  context.stroke();
  context.restore();
}

/** 맨 앞의 차는 노선 이름을 달고 타는 곳까지 선을 긋는다. 나머지는 점으로 그린다. */
export function drawFleet(
  context: CanvasRenderingContext2D,
  camera: Camera,
  viewport: Viewport,
  palette: Palette,
  { label, background, color, path, vehicles }: Fleet
): void {
  context.save();
  context.lineCap = context.lineJoin = "round";
  context.beginPath();
  for (const place of [vehicles[0].place, ...path]) {
    const { x, y } = toScreen(camera, viewport, place);
    context.lineTo(x, y);
  }
  context.strokeStyle = palette.land;
  context.lineWidth = 6;
  context.stroke();
  context.strokeStyle = background;
  context.lineWidth = 2.5;
  context.stroke();

  context.font = `600 12px ${palette.font}`;
  context.textBaseline = "middle";
  const badge = { width: context.measureText(label).width + 32, height: 24 };
  const dot = { width: 12, height: 12 };
  context.lineWidth = 5;
  for (const { place } of vehicles.toReversed()) {
    const isFirst = place === vehicles[0].place;
    const { width, height } = isFirst ? badge : dot;
    const { x, y } = toScreen(camera, viewport, place);
    context.save();
    context.translate(x - width / 2, y - height / 2);
    context.beginPath();
    context.roundRect(0, 0, width, height, height / 2);
    context.strokeStyle = palette.land;
    context.stroke();
    context.fillStyle = background;
    context.fill();
    if (isFirst) {
      context.fillStyle = color;
      context.fillText(label, 23, height / 2 + 0.5);
      context.translate(6, 5);
      context.scale(0.58, 0.58);
      context.fill(VEHICLE, "evenodd");
    }
    context.restore();
  }
  context.restore();
}

/** 이름표가 표식을 가리지 않게 비워 둘 자리 */
export function markerBox({ x, y }: Point) {
  return { left: x - 17, right: x + 17, top: y - 17, bottom: y + 17 };
}
