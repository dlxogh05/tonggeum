import type { Point } from "../network/geo.ts";

/** 화면 가운데에 놓인 곳과 확대한 정도 */
export interface Camera {
  center: Point;
  /** 1m가 화면에서 차지하는 픽셀 */
  zoom: number;
}

/** 지도가 놓인 네모. padding은 다른 것에 가려진 가장자리다. 단위는 CSS 픽셀 */
export interface Viewport {
  width: number;
  height: number;
  padding: Padding;
}

export interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const MIN_ZOOM = 0.004;
const MAX_ZOOM = 1.5;
/** 수도권을 벗어난 곳까지 끌고 가지 못하게 한다. */
const REACH = { west: -60_000, east: 75_000, south: -65_000, north: 65_000 };

export function middleOf({ width, height, padding }: Viewport): Point {
  return {
    x: (padding.left + width - padding.right) / 2,
    y: (padding.top + height - padding.bottom) / 2
  };
}

export function toScreen({ center, zoom }: Camera, viewport: Viewport, place: Point): Point {
  const middle = middleOf(viewport);
  return { x: middle.x + (place.x - center.x) * zoom, y: middle.y - (place.y - center.y) * zoom };
}

export function toPlace({ center, zoom }: Camera, viewport: Viewport, spot: Point): Point {
  const middle = middleOf(viewport);
  return { x: center.x + (spot.x - middle.x) / zoom, y: center.y - (spot.y - middle.y) / zoom };
}

export function pan({ center, zoom }: Camera, dx: number, dy: number): Camera {
  return keepInReach({ center: { x: center.x - dx / zoom, y: center.y + dy / zoom }, zoom });
}

/** spot에 보이던 곳이 그 자리에 남도록 확대한다. */
export function zoomAt(camera: Camera, viewport: Viewport, spot: Point, factor: number): Camera {
  const zoom = clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const place = toPlace(camera, viewport, spot);
  const ratio = camera.zoom / zoom;
  return keepInReach({
    center: {
      x: place.x + (camera.center.x - place.x) * ratio,
      y: place.y + (camera.center.y - place.y) * ratio
    },
    zoom
  });
}

/** 점들이 모두 보이는 자리. 점이 하나뿐이거나 붙어 있으면 maxZoom까지만 다가간다. */
export function fit({ width, height, padding }: Viewport, places: readonly Point[], maxZoom: number): Camera {
  const xs = places.map(({ x }) => x);
  const ys = places.map(({ y }) => y);
  const [west, east] = [Math.min(...xs), Math.max(...xs)];
  const [south, north] = [Math.min(...ys), Math.max(...ys)];
  const margin = 0.8;
  const zoom = Math.min(
    ((width - padding.left - padding.right) * margin) / (east - west),
    ((height - padding.top - padding.bottom) * margin) / (north - south),
    maxZoom
  );
  return { center: { x: (west + east) / 2, y: (south + north) / 2 }, zoom: Math.max(zoom, MIN_ZOOM) };
}

/** 두 자리 사이. 확대는 비율로 이어야 빠르기가 고르게 느껴진다. */
export function between(from: Camera, to: Camera, progress: number): Camera {
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return {
    center: { x: mix(from.center.x, to.center.x), y: mix(from.center.y, to.center.y) },
    zoom: from.zoom * (to.zoom / from.zoom) ** progress
  };
}

function keepInReach({ center, zoom }: Camera): Camera {
  return {
    center: { x: clamp(center.x, REACH.west, REACH.east), y: clamp(center.y, REACH.south, REACH.north) },
    zoom
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
