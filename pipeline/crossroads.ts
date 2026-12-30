/**
 * 신호가 언제 바뀌는지 알려 주는 서울 교차로의 자리를 받아 src/data/crossroads.json에 적는다.
 *   npm run build:crossroads
 *
 * .env.local에 DATA_GO_KR_KEY가 있어야 한다. 교차로 번호는 실시간 신호를 물을 때 쓰는 번호와 같다.
 */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CrossroadsFile } from "../src/network/format.ts";
import { toPlane } from "../src/network/geo.ts";
import { fetchText } from "./collect/http.ts";
import { dataDir } from "./paths.ts";

// 행정안전부 한국지역정보개발원_(전국 통합데이터) 교통안전 신호등 실시간 정보(공공데이터포털 15157604)
const SERVICE = "https://apis.data.go.kr/B551982/rti/crsrd_map_info";
const PAGE = 1000;
const SEOUL = "11";

interface Row {
  stdgCd: string;
  crsrdId: string;
  mapCtptIntLat: string;
  mapCtptIntLot: string;
}

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const rows: Row[] = [];
for (let page = 1, total = Infinity; rows.length < total; page++) {
  const serviceKey = decodeURIComponent(process.env.DATA_GO_KR_KEY ?? "");
  const query = new URLSearchParams({ serviceKey, pageNo: String(page), numOfRows: String(PAGE), type: "json" });
  const text = await fetchText(`${SERVICE}?${query}`, {
    verify(body) {
      if (!JSON.parse(body).body?.items?.item?.length) throw new Error("응답에 교차로가 없음");
    }
  });
  const { items, totalCount } = JSON.parse(text).body;
  rows.push(...items.item);
  total = Number(totalCount);
}

const crossroads: CrossroadsFile = rows
  .filter(({ stdgCd }) => stdgCd.startsWith(SEOUL))
  .map(({ crsrdId, mapCtptIntLat, mapCtptIntLot }) => {
    const { x, y } = toPlane({ lat: Number(mapCtptIntLat), lon: Number(mapCtptIntLot) });
    return [Number(crsrdId), Math.round(x), Math.round(y)] as [number, number, number];
  })
  .sort(([a], [b]) => a - b);
await writeFile(join(dataDir, "crossroads.json"), JSON.stringify(crossroads));
console.log(`교차로 ${rows.length.toLocaleString()}곳 가운데 서울 ${crossroads.length.toLocaleString()}곳`);
