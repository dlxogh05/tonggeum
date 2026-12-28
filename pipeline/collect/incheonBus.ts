import { join } from "node:path";
import { eachLimit, fetchText, readJson, save, saveOnce } from "./http.ts";

// 국토교통부_(TAGO)_버스노선정보(data.go.kr 15098529)
const BASE = "https://apis.data.go.kr/1613000/BusRouteInfoInqireService";
const INCHEON = "23";

export interface TagoRoute {
  routeid: string;
  routeno: string | number;
  routetp?: string;
  endnodenm?: string;
}

export interface TagoRouteInfo extends TagoRoute {
  /** 기점 첫차·막차 "0615" 또는 2100 */
  startvehicletime?: string | number;
  endvehicletime?: string | number;
  /** 배차간격(분) */
  intervaltime?: number;
  intervalsattime?: number;
  intervalsuntime?: number;
}

export interface TagoStop {
  nodeid: string;
  nodenm: string;
  nodeord: number;
  gpslati: number;
  gpslong: number;
  /** 0 상행 · 1 하행 */
  updowncd?: number;
}

/** 결과가 하나면 배열이 아니라 객체로 오고, 없으면 빈 문자열로 온다. */
interface Envelope<T> {
  response: { header: { resultCode: string; resultMsg: string }; body?: { items: { item: T | T[] } | "" } };
}

async function call(operation: string, params: Record<string, string>): Promise<string> {
  const url = new URL(`${BASE}/${operation}`);
  url.search = new URLSearchParams({
    serviceKey: process.env.DATA_GO_KR_KEY ?? "",
    _type: "json",
    cityCode: INCHEON,
    numOfRows: "1000",
    ...params
  }).toString();
  return fetchText(url, {
    verify(text) {
      const { header } = (JSON.parse(text) as Envelope<unknown>).response;
      if (header.resultCode !== "00") throw new Error(`TAGO ${operation}: ${header.resultMsg}`);
    }
  });
}

async function readItems<T>(path: string): Promise<T[]> {
  const items = (await readJson<Envelope<T>>(path)).response.body?.items;
  if (!items) return [];
  return Array.isArray(items.item) ? items.item : [items.item];
}

export async function collectIncheonBus(dir: string): Promise<void> {
  await save(join(dir, "routes.json"), await call("getRouteNoList", {}));
  const routes = await readIncheonRoutes(dir);

  const failures = await eachLimit(routes, 4, async ({ routeid: routeId }) => {
    await saveOnce(join(dir, "info", `${routeId}.json`), () => call("getRouteInfoIem", { routeId }));
    await saveOnce(join(dir, "stops", `${routeId}.json`), () => call("getRouteAcctoThrghSttnList", { routeId }));
  });
  console.log(`인천버스: 노선 ${routes.length}개, 실패 ${failures.length}개`);
  for (const { item, error } of failures.slice(0, 5)) console.log(`  ${item.routeno}: ${error.message}`);
}

export const readIncheonRoutes = (dir: string) => readItems<TagoRoute>(join(dir, "routes.json"));

export const readIncheonInfo = async (dir: string, routeId: string) =>
  (await readItems<TagoRouteInfo>(join(dir, "info", `${routeId}.json`)))[0];

export const readIncheonStops = (dir: string, routeId: string) =>
  readItems<TagoStop>(join(dir, "stops", `${routeId}.json`));
