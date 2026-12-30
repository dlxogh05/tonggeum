import { distance, type Point } from "../network/geo.ts";
import { pointAt, slice } from "../streets/graph.ts";
import { listenGestures } from "./gestures.ts";
import { drawHome, drawPlace, markerBox } from "./markers.ts";
import { readPalette, type Palette } from "./palette.ts";
import { project, type StreetLayer, type View } from "./streetLayer.ts";

export interface StreetScene {
  layer: StreetLayer;
  /** 걷는 길 */
  path: readonly Point[];
  /** 그 길에서 지나온 거리(m) */
  passed: number;
  /** 다음에 꺾거나 건널 곳까지의 거리. 길의 시작부터 잰다. */
  turnAt: number | null;
  /** 지금 있는 곳. 모르면 null */
  me: Point | null;
  /** 위로 둘 방향(도) */
  heading: number;
  goal: { place: Point; isHome: boolean };
}

/** 나를 따라가거나, 길을 한눈에 보거나, 손으로 옮긴 자리를 본다. */
export type Look = "me" | "whole" | "free";

/** 걸을 때 보기 좋은 크기. 390px 폭의 폰에서 160m쯤이 보인다. */
const WALKING_ZOOM = 2.4;
const ZOOMS = { min: 0.12, max: 8 };
/** 앞쪽이 더 보이게 나를 아래쪽에 둔다. */
const MY_HEIGHT = 0.7;
/** 길을 한눈에 볼 때 비워 두는 둘레(픽셀). 위에는 방향 표지가, 아래에는 단추가 있다. */
const ROOM = { side: 32, top: 92, bottom: 76 };
/** 이 시간마다 남은 거리의 63%를 따라잡는다. */
const EASE_MS = 220;
/** 꺾는 곳에 그리는 화살표의 앞뒤(m) */
const ARROW = { before: 12, after: 14 };

/** 길안내에 쓰는 지도. 가는 쪽이 위로 오게 돌린다. */
export class StreetView {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly palette: Palette;
  private readonly controller: () => void;
  private readonly observer: ResizeObserver;
  private scene: StreetScene | null = null;
  private view: View | null = null;
  private look: Look = "me";
  private frame = 0;
  private drawnAt = 0;

  constructor(canvas: HTMLCanvasElement, onLook: (look: Look) => void) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d")!;
    this.palette = readPalette(canvas);
    const free = () => {
      if (this.look === "free") return;
      this.look = "free";
      onLook("free");
    };
    this.controller = listenGestures(canvas, {
      onTouch: () => {},
      onTap: () => {},
      onPan: (dx, dy) => {
        free();
        this.pan(dx, dy);
      },
      onZoom: (spot, factor) => {
        free();
        this.zoomAt(spot, factor);
      }
    });
    this.observer = new ResizeObserver(() => this.wake());
    this.observer.observe(canvas);
  }

  show(scene: StreetScene): void {
    this.scene = scene;
    this.wake();
  }

  lookAt(look: Look): void {
    this.look = look;
    this.wake();
  }

  close(): void {
    cancelAnimationFrame(this.frame);
    this.controller();
    this.observer.disconnect();
  }

  private wake(): void {
    if (this.frame) return;
    this.drawnAt = performance.now();
    this.frame = requestAnimationFrame(this.draw);
  }

  private readonly draw = (now: number): void => {
    this.frame = 0;
    const { scene, canvas, context, palette } = this;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!scene || width === 0) return;
    const scale = Math.min(devicePixelRatio, 3);
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }

    const wanted = this.look === "me" ? followMe(scene, width, height) : this.look === "whole" ? fitWhole(scene, width, height) : null;
    const isSettled = wanted === null || this.view === null || isSame(this.view, wanted);
    if (wanted) this.view = this.view && !isSettled ? between(this.view, wanted, 1 - Math.exp(-(now - this.drawnAt) / EASE_MS)) : wanted;
    const view = { ...this.view!, width, height };
    this.drawnAt = now;

    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.fillStyle = palette.land;
    context.fillRect(0, 0, width, height);
    scene.layer.drawGround(context, view, palette);
    this.drawPath(view, scene);
    const goal = project(view, scene.goal.place);
    const me = project(view, scene.me ?? scene.path[0]);
    scene.layer.drawNames(context, view, palette, [markerBox(goal), markerBox(me)]);
    if (scene.goal.isHome) drawHome(context, goal, true, palette);
    else drawPlace(context, goal, palette);
    if (scene.me) drawWalker(context, me, view.heading, scene.heading, palette);
    else drawStart(context, me, palette);
    if (!isSettled) this.frame = requestAnimationFrame(this.draw);
  };

  private drawPath(view: View, { path, passed, turnAt }: StreetScene): void {
    const { context, palette } = this;
    context.save();
    context.lineCap = context.lineJoin = "round";
    const stroke = (line: readonly Point[], color: string, width: number) => {
      context.beginPath();
      for (const place of line) {
        const { x, y } = project(view, place);
        context.lineTo(x, y);
      }
      context.strokeStyle = color;
      context.lineWidth = width;
      context.stroke();
    };
    stroke(path, palette.land, 13);
    if (passed > 0) stroke(slice(path, 0, passed), palette.exitDim, 5);
    stroke(slice(path, passed, Infinity), palette.exit, 8);
    if (turnAt !== null) {
      const arrow = slice(path, Math.max(turnAt - ARROW.before, 0), turnAt + ARROW.after);
      stroke(arrow, palette.ink, 5);
      const [tail, tip] = [project(view, pointAt(arrow, ARROW.before + ARROW.after - 4)), project(view, arrow.at(-1)!)];
      context.translate(tip.x, tip.y);
      context.rotate(Math.atan2(tip.y - tail.y, tip.x - tail.x));
      context.beginPath();
      context.moveTo(9, 0);
      context.lineTo(-5, -8);
      context.lineTo(-5, 8);
      context.closePath();
      context.fillStyle = palette.ink;
      context.fill();
    }
    context.restore();
  }

  private pan(dx: number, dy: number): void {
    if (!this.view) return;
    const { center, zoom, heading } = this.view;
    const turn = (heading * Math.PI) / 180;
    this.view.center = {
      x: center.x - (dx * Math.cos(turn) - dy * Math.sin(turn)) / zoom,
      y: center.y + (dx * Math.sin(turn) + dy * Math.cos(turn)) / zoom
    };
    this.wake();
  }

  /** spot에 보이던 곳이 그 자리에 남도록 확대한다. */
  private zoomAt(spot: Point, factor: number): void {
    if (!this.view) return;
    const { zoom, middle } = this.view;
    const next = Math.min(Math.max(zoom * factor, ZOOMS.min), ZOOMS.max);
    const kept = 1 - zoom / next;
    this.pan((middle.x - spot.x) * kept, (middle.y - spot.y) * kept);
    this.view.zoom = next;
  }
}

function followMe({ me, path, heading }: StreetScene, width: number, height: number): View {
  return { center: me ?? path[0], middle: { x: width / 2, y: height * MY_HEIGHT }, zoom: WALKING_ZOOM, heading, width, height };
}

/** 남은 길이 다 보이게 북쪽을 위로 둔다. */
function fitWhole({ me, path, passed, goal }: StreetScene, width: number, height: number): View {
  const places = [goal.place, ...slice(path, passed, Infinity), ...(me ? [me] : [])];
  const [xs, ys] = [places.map(({ x }) => x), places.map(({ y }) => y)];
  const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const zoom = Math.min((width - ROOM.side * 2) / (east - west), (height - ROOM.top - ROOM.bottom) / (north - south), WALKING_ZOOM);
  return {
    center: { x: (west + east) / 2, y: (south + north) / 2 },
    middle: { x: width / 2, y: (height + ROOM.top - ROOM.bottom) / 2 },
    zoom: Math.max(zoom, ZOOMS.min),
    heading: 0,
    width,
    height
  };
}

const turnOf = (from: number, to: number) => ((to - from + 540) % 360) - 180;

function between(from: View, to: View, share: number): View {
  const mix = (a: number, b: number) => a + (b - a) * share;
  return {
    ...to,
    center: { x: mix(from.center.x, to.center.x), y: mix(from.center.y, to.center.y) },
    middle: { x: mix(from.middle.x, to.middle.x), y: mix(from.middle.y, to.middle.y) },
    zoom: from.zoom * (to.zoom / from.zoom) ** share,
    heading: from.heading + turnOf(from.heading, to.heading) * share
  };
}

const isSame = (a: View, b: View) =>
  distance(a.center, b.center) * b.zoom < 0.5 &&
  distance(a.middle, b.middle) < 0.5 &&
  Math.abs(a.zoom / b.zoom - 1) < 0.005 &&
  Math.abs(turnOf(a.heading, b.heading)) < 0.3;

/** 나설 곳 */
function drawStart(context: CanvasRenderingContext2D, { x, y }: Point, palette: Palette): void {
  context.save();
  context.beginPath();
  context.arc(x, y, 9, 0, Math.PI * 2);
  context.fillStyle = palette.exit;
  context.fill();
  context.lineWidth = 4;
  context.strokeStyle = palette.ink;
  context.stroke();
  context.restore();
}

/** 걷고 있는 나. 앞을 보는 쪽으로 뾰족하다. */
function drawWalker(context: CanvasRenderingContext2D, { x, y }: Point, mapHeading: number, heading: number, palette: Palette): void {
  context.save();
  context.translate(x, y);
  context.fillStyle = palette.exit;
  context.globalAlpha = 0.22;
  context.beginPath();
  context.arc(0, 0, 26, 0, Math.PI * 2);
  context.fill();
  context.globalAlpha = 1;
  context.rotate(((heading - mapHeading) * Math.PI) / 180);
  context.beginPath();
  context.moveTo(0, -15);
  context.lineTo(11, 12);
  context.lineTo(0, 6);
  context.lineTo(-11, 12);
  context.closePath();
  context.lineJoin = "round";
  context.lineWidth = 6;
  context.strokeStyle = palette.ink;
  context.stroke();
  context.fill();
  context.restore();
}
