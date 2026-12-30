import { join } from "node:path";
import { fetchText, keyOf, readJson, save } from "./http.ts";

// 서울시 지하철 호선별 역별 시간대별 승하차 인원(서울 열린데이터광장 OA-12252)
const SERVICE = "CardSubwayTime";

/** 지난달 것은 5일쯤 올라온다. 그 전에는 지지난달 것을 쓴다. */
function latestMonth(today = new Date()): string {
  const monthsAgo = today.getDate() > 6 ? 1 : 2;
  const month = new Date(today.getFullYear(), today.getMonth() - monthsAgo);
  return `${month.getFullYear()}${String(month.getMonth() + 1).padStart(2, "0")}`;
}

/** 역 하나의 한 달 승하차 인원. 칸 이름은 HR_22_GET_ON_NOPE처럼 생겼다. */
export interface RidersRow {
  SBWY_ROUT_LN_NM: string;
  STTN: string;
  [hourColumn: `HR_${number}_GET_ON_NOPE`]: number;
}

type Envelope = Record<typeof SERVICE, { RESULT: { CODE: string; MESSAGE: string }; row: RidersRow[] }>;

export async function collectSubwayRiders(dir: string): Promise<void> {
  const month = latestMonth();
  const url = `http://openapi.seoul.go.kr:8088/${keyOf("SEOUL_OPENAPI_KEY")}/json/${SERVICE}/1/1000/${month}/`;
  const text = await fetchText(url, {
    verify(body) {
      const result = (JSON.parse(body) as Partial<Envelope>)[SERVICE]?.RESULT;
      if (result?.CODE !== "INFO-000") throw new Error(result?.MESSAGE ?? "응답에 승하차 인원이 없음");
    }
  });
  await save(join(dir, "riders.json"), text);
  console.log(`지하철 시간대별 승차 인원: ${month}, ${(JSON.parse(text) as Envelope)[SERVICE].row.length}개 역`);
}

export async function readSubwayRiders(dir: string): Promise<RidersRow[]> {
  return (await readJson<Envelope>(join(dir, "riders.json")))[SERVICE].row;
}
