import type { StopCurfews } from "../engine/night.ts";
import type { BasemapFile } from "../network/format.ts";
import type { Point } from "../network/geo.ts";
import type { Stops } from "../network/network.ts";
import { Basemap } from "./basemap.ts";
import { between, fit, middleOf, pan, toPlace, toScreen, zoomAt, type Camera, type Padding, type Viewport } from "./camera.ts";
import { drawFleets, Fleets, type Fleet } from "./fleets.ts";
import { listenGestures } from "./gestures.ts";
import { isLit, Labels, type Label } from "./labels.ts";
import { Lights } from "./lights.ts";
import { drawHome, drawMe, drawPlace, drawRoute, markerBox, type Route } from "./markers.ts";
import { readPalette } from "./palette.ts";
import { Streets } from "./streets.ts";

/** 지도에 보일 것 */
export interface Scene {
  basemap: BasemapFile | null;
  stops: Stops | null;
  /** 정류장마다 막차와 심야버스가 끊기는 시각(초). 아직 계산 전이면 null */
  curfews: StopCurfews | null;
  traffic: Float32Array | null;
  labels: readonly Label[];
  /** 불빛에 반영할 시각(초) */
  time: number;
  homes: readonly Point[];
  /** homes 맨 앞이 내 집인지 */
  hasMine: boolean;
  place: Point | null;
  /** 뒤에 있을수록 위에 그린다. */
  routes: readonly Route[];
  /** 탈 노선마다 지금 다니는 차들 */
  fleets: readonly Fleet[];
  /** 귀갓길을 미리 가 볼 때 내가 있을 곳 */
  me: Point | null;
}

/** 불빛이 집에서 지도 끝까지 퍼지는 거리와 시간 */
const WAVE_METERS = 130_000;
const WAVE_MS = 1800;
const FLIGHT_MS = 900;
/** 정류장 이름은 이만큼 다가갔을 때 화면 안의 것만 찾는다. */
const STOP_LABEL_ZOOM = 0.5;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

type Layer = "base" | "lights" | "names" | "fleet";
const ALL_LAYERS: readonly Layer[] = ["base", "lights", "names", "fleet"];

/** 캔버스 네 장을 겹쳐 그리는 지도. 바뀐 장만 다시 그린다. */
export class MapView {
  private readonly canvases: Record<Layer, HTMLCanvasElement>;
  private readonly base: CanvasRenderingContext2D;
  private readonly names: CanvasRenderingContext2D;
  private readonly fleetContext: CanvasRenderingContext2D;
  private readonly palette;
  private readonly labels = new Labels();
  private readonly streets = new Streets(() => this.redraw("base", "names"));
  private readonly cleanUps: (() => void)[] = [];
  /** 첫 화면이 늦어지지 않게 정류장 자료가 온 뒤에 준비한다. WebGL2가 없는 기기에서는 null */
  private lights?: Lights | null;
  private basemap: Basemap | null = null;
  private scene: Scene | null = null;
  private camera: Camera | null = null;
  /** 화면에 맞춰 보여 주고 있는 곳들. 지도를 손으로 움직이면 놓아준다. */
  private framed: { places: readonly Point[]; maxZoom: number } | null = null;
  private viewport: Viewport = { width: 1, height: 1, padding: { top: 0, right: 0, bottom: 0, left: 0 } };
  private wave = { from: { x: 0, y: 0 }, meters: WAVE_METERS };
  private readonly fleets = new Fleets();
  private stopWave = () => {};
  private stopFlight = () => {};
  /** 달리는 차를 다시 그릴 차례 */
  private nextDrive = 0;
  private isFlying = false;
  private stale = new Set<Layer>();
  private frame = 0;

  constructor(root: HTMLElement, handlers: { onTap(place: Point): void }) {
    const layer = () => root.appendChild(document.createElement("canvas"));
    this.canvases = { base: layer(), lights: layer(), names: layer(), fleet: layer() };
    this.base = this.canvases.base.getContext("2d", { alpha: false })!;
    this.names = this.canvases.names.getContext("2d")!;
    this.fleetContext = this.canvases.fleet.getContext("2d")!;
    this.palette = readPalette(root);
    this.resize(root.clientWidth, root.clientHeight);

    const observer = new ResizeObserver(([{ contentRect }]) => this.resize(contentRect.width, contentRect.height));
    observer.observe(root);
    this.cleanUps.push(
      () => observer.disconnect(),
      listenGestures(root, {
        onTouch: () => {
          this.stopFlight();
          this.isFlying = false;
        },
        onPan: (dx, dy) => this.panBy(dx, dy),
        onZoom: (spot, factor) => this.zoomBy(factor, spot),
        onTap: (spot) => this.camera && handlers.onTap(toPlace(this.camera, this.viewport, spot))
      })
    );

    // 화면을 오래 가려 두면 브라우저가 그래픽 메모리를 거둬 간다.
    this.canvases.lights.addEventListener("webglcontextlost", (event) => event.preventDefault());
    this.canvases.lights.addEventListener("webglcontextrestored", () => {
      this.lights = lightUp(this.canvases.lights);
      this.kindle();
      this.redraw("lights");
    });
    // 한글 글꼴은 화면에 나온 글자만큼 조각조각 받아 온다.
    const onFontsLoaded = () => {
      this.labels.forgetWidths();
      this.redraw("names");
    };
    document.fonts.addEventListener("loadingdone", onFontsLoaded);
    this.cleanUps.push(() => document.fonts.removeEventListener("loadingdone", onFontsLoaded));
  }

  destroy(): void {
    this.stopWave();
    this.stopFlight();
    clearTimeout(this.nextDrive);
    cancelAnimationFrame(this.frame);
    for (const cleanUp of this.cleanUps) cleanUp();
    for (const canvas of Object.values(this.canvases)) canvas.remove();
  }

  show(scene: Scene): void {
    const before = this.scene;
    this.scene = scene;
    const isChanged = (...keys: (keyof Scene)[]) => keys.some((key) => scene[key] !== before?.[key]);
    if (scene.basemap && isChanged("basemap")) {
      this.basemap = new Basemap(scene.basemap);
      this.redraw("base");
    }
    if (isChanged("curfews", "traffic", "stops")) {
      this.kindle();
      if (scene.curfews) this.spread(scene.homes.at(-1)!);
    }
    if (isChanged("curfews", "traffic", "stops", "time")) this.redraw("lights");
    if (isChanged("labels", "homes", "hasMine", "place", "routes", "stops")) this.redraw("names");
    if (isChanged("fleets")) this.fleets.change(scene.fleets, performance.now());
    if (isChanged("fleets", "me")) this.redraw("fleet");
    if (isChanged("time") && scene.labels.some(({ until }) => isLit(until, scene.time) !== isLit(until, before?.time))) {
      this.redraw("names");
    }
  }

  /** 가려진 가장자리가 달라지면 가운데도 옮겨 간다. */
  setPadding(padding: Padding): void {
    this.viewport = { ...this.viewport, padding };
    if (this.framed && !this.isFlying) this.flyTo(this.framed.places, this.framed.maxZoom);
    this.redraw(...ALL_LAYERS);
  }

  /** 점들이 모두 보이는 자리로 옮겨 간다. 아직 그린 것이 없으면 날아가지 않고 바로 그 자리에서 시작한다. */
  flyTo(places: readonly Point[], maxZoom: number): void {
    const from = this.camera;
    this.framed = { places, maxZoom };
    this.stopFlight();
    if (!from || !this.basemap) {
      this.move(fit(this.viewport, places, maxZoom));
      return;
    }
    // 날아가는 사이에 가려진 폭이 바뀔 수 있어 닿을 자리를 그때그때 다시 잡는다.
    this.isFlying = true;
    this.stopFlight = animate(FLIGHT_MS, (progress) => {
      this.isFlying = progress < 1;
      this.move(between(from, fit(this.viewport, places, maxZoom), easeInOut(progress)));
    });
  }

  /** 보여 주던 곳에 더해 이곳들도 보이게 한다. 지도를 손으로 움직인 뒤라면 그대로 둔다. */
  widen(places: readonly Point[]): void {
    if (this.framed) this.flyTo([...this.framed.places, ...places], this.framed.maxZoom);
  }

  zoomBy(factor: number, spot = middleOf(this.viewport)): void {
    this.framed = null;
    if (this.camera) this.move(zoomAt(this.camera, this.viewport, spot, factor));
  }

  panBy(dx: number, dy: number): void {
    this.framed = null;
    if (this.camera) this.move(pan(this.camera, dx, dy));
  }

  get center(): Point | null {
    return this.camera && this.camera.center;
  }

  private kindle(): void {
    const { stops, curfews, traffic } = this.scene ?? {};
    if (!stops) return;
    if (this.lights === undefined) this.lights = lightUp(this.canvases.lights);
    this.lights?.change({
      stops,
      curfews: curfews ?? { last: new Int32Array(stops.count), overnight: new Int32Array(stops.count) },
      traffic: traffic ?? new Float32Array(stops.count)
    });
  }

  /** 새로 계산한 불빛을 집에서부터 퍼뜨린다. */
  private spread(from: Point): void {
    this.stopWave();
    this.wave = { from, meters: 0 };
    this.stopWave = animate(WAVE_MS, (progress) => {
      this.wave = { from, meters: WAVE_METERS * progress ** 2 };
      this.redraw("lights");
    });
  }

  /** 달리는 차들을 지금 자리에 그리고, 눈에 띄게 움직일 때쯤 다시 그린다. */
  private drive(camera: Camera): void {
    const now = performance.now();
    drawFleets(this.fleetContext, (place) => toScreen(camera, this.viewport, place), camera.zoom, this.palette, this.fleets.placedAt(now));
    clearTimeout(this.nextDrive);
    const pause = this.fleets.pauseAt(now, camera.zoom);
    if (pause !== null) this.nextDrive = window.setTimeout(() => this.redraw("fleet"), pause);
  }

  private move(camera: Camera): void {
    this.camera = camera;
    this.redraw(...ALL_LAYERS);
  }

  private resize(width: number, height: number): void {
    this.viewport = { ...this.viewport, width, height };
    const sharp = Math.min(devicePixelRatio, 3);
    // 불빛은 번져 보이는 그림이라 두 배까지만 촘촘해도 차이가 없다.
    for (const [canvas, ratio] of [
      [this.canvases.base, sharp],
      [this.canvases.lights, Math.min(sharp, 2)],
      [this.canvases.names, sharp],
      [this.canvases.fleet, sharp]
    ] as const) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    this.base.scale(sharp, sharp);
    this.names.scale(sharp, sharp);
    this.fleetContext.scale(sharp, sharp);
    if (this.framed && !this.isFlying) this.camera = fit(this.viewport, this.framed.places, this.framed.maxZoom);
    // 크기를 바꾸면 캔버스가 비므로 다음 차례를 기다리지 않고 그린다.
    this.redraw(...ALL_LAYERS);
    this.draw();
  }

  private redraw(...layers: Layer[]): void {
    for (const layer of layers) this.stale.add(layer);
    this.frame ||= requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const { scene, camera, viewport, palette, stale } = this;
    if (!scene || !camera) return;
    this.stale = new Set();
    if (stale.has("base")) {
      this.basemap?.draw(this.base, camera, viewport, palette);
      this.streets.drawGround(this.base, camera, viewport, palette);
      // 날아가는 길에 스치는 칸은 받지 않는다.
      if (!this.isFlying) this.streets.load(camera, viewport);
    }
    if (stale.has("lights") && this.lights) {
      if (this.lights.isReady) this.lights.draw(camera, viewport, { time: scene.time, wave: this.wave });
      else this.redraw("lights");
    }
    if (stale.has("names")) this.drawNames(scene, camera);
    if (stale.has("fleet")) {
      this.fleetContext.clearRect(0, 0, viewport.width, viewport.height);
      this.drive(camera);
      if (scene.me) drawMe(this.fleetContext, toScreen(camera, viewport, scene.me), palette);
    }
  }

  private drawNames(scene: Scene, camera: Camera): void {
    const { viewport, palette } = this;
    this.names.clearRect(0, 0, viewport.width, viewport.height);
    for (const route of scene.routes) drawRoute(this.names, camera, viewport, palette, route);
    const homes = scene.homes.map((home) => toScreen(camera, viewport, home));
    const place = scene.place && toScreen(camera, viewport, scene.place);
    const taken = [...homes, ...(place ? [place] : [])].map(markerBox);
    this.labels.draw(this.names, camera, viewport, palette, {
      labels: [...scene.labels, ...this.stopLabels(scene, camera)],
      time: scene.time,
      taken
    });
    this.streets.drawNames(this.names, camera, viewport, palette, taken);
    if (place) drawPlace(this.names, place, palette);
    homes.forEach((home, i) => drawHome(this.names, home, scene.hasMine && i === 0, palette));
  }

  private stopLabels({ stops }: Scene, { center, zoom }: Camera): Label[] {
    if (!stops || zoom < STOP_LABEL_ZOOM) return [];
    const reach = Math.hypot(this.viewport.width, this.viewport.height) / 2 / zoom;
    return stops.grid
      .within(center, reach)
      .filter((stop) => stop >= stops.stationLines.length)
      .map((stop) => ({ name: stops.names[stop], place: { x: stops.x[stop], y: stops.y[stop] }, kind: "stop" }));
  }
}

/** WebGL2가 없는 기기에서는 불빛 없이 바탕과 이름만 그린다. 끊긴 동네는 이름이 흐려지는 것으로 알 수 있다. */
function lightUp(canvas: HTMLCanvasElement): Lights | null {
  try {
    return new Lights(canvas);
  } catch (error) {
    console.error(error);
    return null;
  }
}

/** 0에서 1까지 한 번 흐른다. 움직임을 줄여 달라고 한 기기에서는 바로 끝난다. */
function animate(duration: number, onProgress: (progress: number) => void): () => void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    onProgress(1);
    return () => {};
  }
  const startedAt = performance.now();
  let frame = requestAnimationFrame(function step(now) {
    const progress = Math.min((now - startedAt) / duration, 1);
    onProgress(progress);
    if (progress < 1) frame = requestAnimationFrame(step);
  });
  return () => cancelAnimationFrame(frame);
}
