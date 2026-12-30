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

/** 집 모양 그림. 24×24 칸에 맞춰 그렸다. */
const HOUSE = new Path2D("M12 4.2 4.4 10.6V20h5.2v-5.4h4.8V20h5.2v-9.4z");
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

/** 이름표가 표식을 가리지 않게 비워 둘 자리 */
export function markerBox({ x, y }: Point) {
  return { left: x - 17, right: x + 17, top: y - 17, bottom: y + 17 };
}
