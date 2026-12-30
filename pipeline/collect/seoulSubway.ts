import { join } from "node:path";
import { eachLimit, fetchText, keyOf, readJson, save, saveOnce } from "./http.ts";

// 서울 열린데이터광장의 노선별 지하철역 정보와 역별 열차 시각표
const STATIONS = "SearchSTNBySubwayLineInfo";
const TIMETABLE = "SearchSTNTimeTableByIDService";

/** 역별 시각표가 있는 노선 */
const LINES = /^0[1-9]호선$/;

export const DAYS = ["평일", "토요일", "휴일"];
const WAYS = ["상행·내선", "하행·외선"];

export interface SeoulStation {
  STATION_CD: string;
  STATION_NM: string;
  /** "04호선" */
  LINE_NUM: string;
}

/** 역을 지나는 열차 하나. 시각은 "24:33:00"이고, 없으면 "00:00:00"이다. */
export interface SeoulStationCall {
  /** "4219", 코레일 열차는 "K224" */
  TRAIN_NO: string;
  ARRIVETIME: string;
  LEFTTIME: string;
}

interface Result {
  RESULT: { CODE: string; MESSAGE: string };
}

async function call<T>(service: string, ...params: (string | number)[]): Promise<T[]> {
  const path = [keyOf("SEOUL_OPENAPI_KEY"), "json", service, 1, 1000, ...params].join("/");
  const read = (text: string): T[] => {
    const answer = JSON.parse(text) as Result & Record<string, Result & { row: T[] }>;
    const { CODE, MESSAGE } = (answer[service] ?? answer).RESULT;
    // 결과가 없다는 뜻이다. 6호선 끝의 고리처럼 한 방향으로만 다니는 역이 있어 정상으로 본다.
    if (CODE === "INFO-200") return [];
    if (CODE !== "INFO-000") throw new Error(`${service}: ${MESSAGE}`);
    return answer[service].row;
  };
  return read(await fetchText(`http://openapi.seoul.go.kr:8088/${path}/`, { verify: read }));
}

export async function collectSeoulSubway(dir: string): Promise<void> {
  const all = await call<SeoulStation>(STATIONS);
  await save(join(dir, "stations.json"), JSON.stringify(all.filter(({ LINE_NUM }) => LINES.test(LINE_NUM))));
  const stations = await readSeoulStations(dir);

  const asks = stations.flatMap(({ STATION_CD }) => DAYS.map((day) => ({ STATION_CD, day })));
  const failures = await eachLimit(asks, 4, async ({ STATION_CD, day }) => {
    await saveOnce(callsFile(dir, STATION_CD, day), async () => {
      const calls = await Promise.all(
        WAYS.map((_, way) => call<SeoulStationCall>(TIMETABLE, STATION_CD, DAYS.indexOf(day) + 1, way + 1))
      );
      // 쓰지 않는 칸까지 두면 200MB가 넘는다.
      const kept = calls.flat().map(({ TRAIN_NO, ARRIVETIME, LEFTTIME }) => ({ TRAIN_NO, ARRIVETIME, LEFTTIME }));
      return JSON.stringify(kept);
    });
  });
  console.log(`서울 지하철: 역 ${stations.length}곳, 실패 ${failures.length}개`);
  for (const { item, error } of failures.slice(0, 5)) console.log(`  ${item.STATION_CD} ${item.day}: ${error.message}`);
}

const callsFile = (dir: string, station: string, day: string) => join(dir, "calls", `${station} ${day}.json`);

export const readSeoulStations = (dir: string) => readJson<SeoulStation[]>(join(dir, "stations.json"));

export const readSeoulStationCalls = (dir: string, station: string, day: string) =>
  readJson<SeoulStationCall[]>(callsFile(dir, station, day));
