import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readJson } from "../collect/http.ts";
import type { BoardFile } from "./boards.ts";

/** 심도 파일이 줄여 쓰거나 옛 이름으로 적은 역 */
const RENAMED: Record<string, string> = {
  "2호선 을지3가": "을지로3가",
  "2호선 을지4가": "을지로4가",
  "2호선 구로디지털": "구로디지털단지",
  "4호선 당고개": "불암산",
  "4호선 미아삼거리": "미아사거리",
  "5호선 애오게": "애오개",
  "5호선 동대문운동장": "동대문역사문화공원",
  "5호선 둔촌": "둔촌동",
  "6호선 DMC": "디지털미디어시티",
  "7호선 뚝섬유원지": "자양",
  "7호선 숭실대": "숭실대입구",
  "7호선 신대방": "신대방삼거리",
  "7호선 광명": "광명사거리"
};

/** 역마다 승강장이 땅에서 몇 m 아래인지. 고가역은 음수다. 키는 subway.ts의 역 id("3호선 충무로")와 같다. */
export async function readStationDepths(dir: string): Promise<Map<string, number>> {
  const files = (await readdir(dir)).filter((name) => name.startsWith("역사심도") && name.endsWith(".csv"));
  const depths = new Map<string, number>();
  for (const file of files) {
    const [header, ...rows] = new TextDecoder("euc-kr").decode(await readFile(join(dir, file))).trim().split(/\r?\n/);
    // 칸 이름이 파일마다 달라서, 선로가 아닌 승강장을 기준으로 잰 칸을 자리로 찾는다.
    const at = header.split(",").findLastIndex((name) => name.includes("깊이"));
    for (const row of rows) {
      const cells = row.split(",");
      const [line, name] = [`${cells[1]}호선`, cells[2].trim()];
      depths.set(`${line} ${RENAMED[`${line} ${name}`] ?? name.replace(/역$/, "")}`, Number(cells[at]));
    }
  }
  const { line, stations = {} } = await readJson<BoardFile>(join(dir, "GTX-A.json"));
  for (const [name, { depth }] of Object.entries(stations)) depths.set(`${line} ${name.replace(/역$/, "")}`, depth);
  return depths;
}
