import { join } from "node:path";
import { eachLimit, fetchText, readJson, save, saveOnce } from "./http.ts";

// 서울특별시_노선정보조회 서비스. "Staion"은 원래 API 이름에 있는 오타다.
const BASE = "http://ws.bus.go.kr/api/rest/busRouteInfo";

export interface SeoulBusRoute {
  busRouteId: string;
  busRouteNm: string;
  /** 1 공항 · 2 마을 · 3 간선 · 4 지선 · 5 순환 · 6 광역 · 7 인천 · 8 경기 · 9 폐지 */
  routeType: string;
  /** 배차간격(분) */
  term: string;
  /** 기점 첫차와 막차 "20261228041000" */
  firstBusTm: string;
  lastBusTm: string;
}

export interface SeoulBusStop {
  station: string;
  stationNm: string;
  arsId: string;
  gpsX: string;
  gpsY: string;
  seq: string;
  /** 이 정류소의 첫차·막차 통과 시각 "HH:MM". 모르면 ":" */
  beginTm: string;
  lastTm: string;
  /** "Y"면 회차 정류소 */
  transYn: string;
}

interface Envelope<T> {
  msgHeader: { headerCd: string; headerMsg: string };
  msgBody: { itemList: T[] | null };
}

/** 인천·경기 노선은 각 지역 API에서 받으므로 뺀다. */
const OTHER_REGION = new Set(["7", "8", "9"]);

function urlOf(operation: string, params: Record<string, string>): URL {
  const url = new URL(`${BASE}/${operation}`);
  url.search = new URLSearchParams({
    serviceKey: process.env.DATA_GO_KR_KEY ?? "",
    resultType: "json",
    ...params
  }).toString();
  return url;
}

async function call(operation: string, params: Record<string, string>): Promise<string> {
  return fetchText(urlOf(operation, params), {
    verify(text) {
      const { msgHeader } = JSON.parse(text) as Envelope<unknown>;
      // 4는 "결과가 없습니다". 정류소가 등록되지 않은 노선이 있어 정상으로 본다.
      if (msgHeader.headerCd !== "0" && msgHeader.headerCd !== "4") {
        throw new Error(`서울버스 ${operation}: ${msgHeader.headerMsg}`);
      }
    }
  });
}

export async function collectSeoulBus(dir: string): Promise<void> {
  await save(join(dir, "routes.json"), await call("getBusRouteList", { strSrch: "" }));
  const routes = await readSeoulBusRoutes(dir);

  const failures = await eachLimit(routes, 8, async ({ busRouteId }) => {
    await saveOnce(join(dir, "stops", `${busRouteId}.json`), () => call("getStaionByRoute", { busRouteId }));
  });
  console.log(`서울버스: 노선 ${routes.length}개, 실패 ${failures.length}개`);
  for (const { item, error } of failures.slice(0, 5)) console.log(`  ${item.busRouteNm}: ${error.message}`);
}

export async function readSeoulBusRoutes(dir: string): Promise<SeoulBusRoute[]> {
  const { msgBody } = await readJson<Envelope<SeoulBusRoute>>(join(dir, "routes.json"));
  return (msgBody.itemList ?? []).filter((route) => !OTHER_REGION.has(route.routeType));
}

export async function readSeoulBusStops(dir: string, busRouteId: string): Promise<SeoulBusStop[]> {
  const { msgBody } = await readJson<Envelope<SeoulBusStop>>(join(dir, "stops", `${busRouteId}.json`));
  return msgBody.itemList ?? [];
}
