import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fetchText, save } from "./http.ts";

// 경기도_기반정보 관리(data.go.kr 15080658). 전 노선이 파일 세 개로 나온다.
const BASE_INFO = "https://apis.data.go.kr/6410000/baseinfoservice/v2/getBaseInfoItemv2";

const FILES = {
  route: "routeDownloadUrl",
  routestation: "routeStationDownloadUrl",
  station: "stationDownloadUrl"
} as const;

type FileName = keyof typeof FILES;

export async function collectGyeonggiBus(dir: string): Promise<void> {
  const url = new URL(BASE_INFO);
  url.search = new URLSearchParams({ serviceKey: process.env.DATA_GO_KR_KEY ?? "", format: "json" }).toString();
  const info = JSON.parse(await fetchText(url)).response.msgBody.baseInfoItem as Record<string, string>;

  await Promise.all(
    Object.entries(FILES).map(async ([name, key]) => save(join(dir, `${name}.txt`), await fetchText(info[key])))
  );
  console.log(`경기버스: ${info.routeVersion}판 노선·경유·정류소 파일`);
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
