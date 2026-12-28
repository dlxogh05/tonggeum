export interface LatLon {
  lat: number;
  lon: number;
}

/** 수도권을 평면으로 펼친 좌표. 동쪽이 x, 북쪽이 y이고 단위는 미터다. */
export interface Point {
  x: number;
  y: number;
}

/** 이 점을 (0, 0)으로 둔다. 수도권 남북 끝에서도 거리 오차가 1%를 넘지 않는다. */
const ORIGIN: LatLon = { lat: 37.5, lon: 127 };
const METERS_PER_LAT = 111_320;
const METERS_PER_LON = METERS_PER_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180);

export function toPlane({ lat, lon }: LatLon): Point {
  return { x: (lon - ORIGIN.lon) * METERS_PER_LON, y: (lat - ORIGIN.lat) * METERS_PER_LAT };
}

export function toLatLon({ x, y }: Point): LatLon {
  return { lat: ORIGIN.lat + y / METERS_PER_LAT, lon: ORIGIN.lon + x / METERS_PER_LON };
}

/** 850을 "850m", 5230을 "5.2km"로 적는다. */
export const formatMeters = (meters: number) =>
  meters < 995 ? `${Math.round(meters / 10) * 10}m` : `${(meters / 1000).toFixed(1)}km`;

export function distance(a: Point, b: Point): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}
