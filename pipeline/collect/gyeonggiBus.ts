import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { koreanDate } from "../koreanDate.ts";
import { fetchText, save } from "./http.ts";

// 경기도_기반정보 관리(data.go.kr 15080658). 전 노선이 파일 세 개로 나온다.
// 파일 이름을 묻는 API에는 인증키가 들지만, 이름이 날짜로 정해져 있고 파일은 누구나 받을 수 있다.
const FILES = ["route", "routestation", "station"] as const;

type FileName = (typeof FILES)[number];

const urlOf = (name: FileName, version: string) => `http://openapi.gbis.go.kr/ws/download?${name}${version}V2.txt`;

const DAY = 24 * 60 * 60 * 1000;
/** 서버는 가장 최근 파일만 남겨 둔다. 오늘 것이 아직 없으면 이만큼까지 거슬러 찾는다. */
const MAX_DAYS_OLD = 14;

export async function collectGyeonggiBus(dir: string): Promise<void> {
  const version = await findVersion();
  await Promise.all(
    FILES.map(async (name) => save(join(dir, `${name}.txt`), await fetchText(urlOf(name, version))))
  );
  console.log(`경기버스: ${version}판 노선·경유·정류소 파일`);
}

/** 파일이 없는 날짜를 부르면 오류 대신 빈 파일이 온다. */
async function findVersion(): Promise<string> {
  for (let daysOld = 0; daysOld <= MAX_DAYS_OLD; daysOld++) {
    const version = koreanDate(Date.now() - daysOld * DAY).replaceAll("-", "");
    if ((await fetchText(urlOf("route", version))) !== "") return version;
  }
  throw new Error(`경기버스: ${MAX_DAYS_OLD}일 안에 나온 파일이 없음`);
}

/** 레코드는 "^", 칸은 "|"로 나뉜다. 첫 레코드가 열 이름이다. */
export async function readGyeonggiTable(dir: string, name: FileName): Promise<Record<string, string>[]> {
  const [header, ...records] = (await readFile(join(dir, `${name}.txt`), "utf8")).split("^");
  const columns = header.split("|");
  return records
    .filter((record) => record !== "")
    .map((record) => {
      const cells = record.split("|");
      return Object.fromEntries(columns.map((column, i) => [column, cells[i] ?? ""]));
    });
}
