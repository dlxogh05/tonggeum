import { join } from "node:path";
import { fetchText, readJson, saveOnce } from "./http.ts";

const OVERPASS = "https://overpass-api.de/api/interpreter";

/** 지하철과 광역버스가 닿는 범위. 남·서·북·동 순서 */
export const CAPITAL_AREA = [36.9, 126.35, 38.1, 127.9] as const;

const bounds = CAPITAL_AREA.join();

const QUERIES = {
  // 시·군·구는 경계까지, 동네는 이름과 자리만
  districts: `relation["boundary"="administrative"]["admin_level"="6"](${bounds});out geom;`,
  neighborhoods: `node["place"~"^(suburb|town|quarter|neighbourhood)$"](${bounds});out;`,
  // 한강·안양천·탄천처럼 이름이 붙은 큰 물
  water: `(way["natural"="water"]["name"](${bounds});relation["natural"="water"]["name"](${bounds}););out geom;`,
  coastline: `way["natural"="coastline"](${bounds});out geom;`
} as const;

export type OsmLayer = keyof typeof QUERIES;

export interface OsmPoint {
  lat: number;
  lon: number;
}

export interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  tags?: Record<string, string>;
  /** 점이면 그 자리 */
  lat?: number;
  lon?: number;
  geometry?: OsmPoint[];
  members?: { type: string; role: string; geometry?: OsmPoint[] }[];
}

export async function collectOpenStreetMap(dir: string): Promise<void> {
  for (const [name, query] of Object.entries(QUERIES)) {
    const state = await saveOnce(join(dir, `${name}.json`), () =>
      fetchText(OVERPASS, {
        method: "POST",
        headers: { "User-Agent": "tonggeum-data-build" },
        body: new URLSearchParams({ data: `[out:json][timeout:120];${query}` }),
        signal: AbortSignal.timeout(150_000)
      })
    );
    console.log(`OSM ${name}: ${(await readOsm(dir, name as OsmLayer)).length}개 (${state === "saved" ? "새로 받음" : "있던 것"})`);
  }
}

export async function readOsm(dir: string, layer: OsmLayer): Promise<OsmElement[]> {
  return (await readJson<{ elements: OsmElement[] }>(join(dir, `${layer}.json`))).elements;
}
