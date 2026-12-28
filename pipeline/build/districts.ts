import type { LatLon } from "../../src/network/geo.ts";
import { readOsm, type OsmElement } from "../collect/openStreetMap.ts";

export interface District {
  name: string;
  center: LatLon;
  contains(point: LatLon): boolean;
}

/** 시·군·구의 이름과 경계 */
export async function readDistricts(osmDir: string): Promise<District[]> {
  return (await readOsm(osmDir, "districts")).map((element) => {
    const boundary = boundaryOf(element);
    const lats = boundary.flatMap((line) => line.map((point) => point.lat));
    const lons = boundary.flatMap((line) => line.map((point) => point.lon));
    const min = { lat: lats.reduce((a, b) => Math.min(a, b)), lon: lons.reduce((a, b) => Math.min(a, b)) };
    const max = { lat: lats.reduce((a, b) => Math.max(a, b)), lon: lons.reduce((a, b) => Math.max(a, b)) };
    return {
      name: element.tags?.["name:ko"] ?? element.tags?.name ?? "",
      center: { lat: (min.lat + max.lat) / 2, lon: (min.lon + max.lon) / 2 },
      contains: (point) =>
        point.lat >= min.lat &&
        point.lat <= max.lat &&
        point.lon >= min.lon &&
        point.lon <= max.lon &&
        crossesOddly(boundary, point)
    };
  });
}

export function districtOf(districts: District[], point: LatLon): number {
  return districts.findIndex((district) => district.contains(point));
}

function boundaryOf({ members = [] }: OsmElement): LatLon[][] {
  return members.flatMap(({ role, geometry }) => (role !== "inner" && geometry ? [geometry] : []));
}

/** 점에서 동쪽으로 그은 선이 경계를 홀수 번 지나면 안에 있다. 경계 조각의 순서는 상관없다. */
function crossesOddly(boundary: LatLon[][], point: LatLon): boolean {
  let crossings = 0;
  for (const line of boundary) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      if (a.lat > point.lat === b.lat > point.lat) continue;
      if (a.lon + ((point.lat - a.lat) / (b.lat - a.lat)) * (b.lon - a.lon) > point.lon) crossings++;
    }
  }
  return crossings % 2 === 1;
}
