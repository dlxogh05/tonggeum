import { join } from "node:path";
import type { BoardFile } from "../build/boards.ts";
import { fetchText, save } from "./http.ts";

/** 신분당선 누리집의 역별 시각표. 국가철도공단 파일은 바뀐 시각이 늦게 실린다(docs/data.md). */
const BOARDS = "https://www.shinbundang.co.kr/dxline/dxline3_1.jsp";

const STATIONS =
  "신사 논현 신논현 강남 양재 양재시민의숲 청계산입구 판교 정자 미금 동천 수지구청 성복 상현 광교중앙 광교".split(" ");
const DAYS = { 평일: "역별시간표 평일", 휴일: "역별시간표 주말" };

/** 새벽 4시 전은 전날 시각표의 끝이다. */
const DAWN = 4;

export async function collectShinbundang(dir: string): Promise<void> {
  const pages = await Promise.all(
    STATIONS.map((_, i) =>
      fetchText(BOARDS, {
        method: "POST",
        body: new URLSearchParams({ st_cd: `SB${String(i + 1).padStart(3, "0")}` }),
        encoding: "euc-kr",
        verify: (page) => readBoard(page, DAYS.평일)
      })
    )
  );
  const runs = Object.entries(DAYS).flatMap(([day, caption]) => {
    const boards = pages.map((page) => readBoard(page, caption));
    const run = (stations: string[], way: "up" | "down") => ({
      day,
      end: stations.at(-1)!,
      boards: Object.fromEntries(
        stations.slice(0, -1).map((name) => [name, boards[STATIONS.indexOf(name)][way].join(" ")])
      )
    });
    return [run(STATIONS, "down"), run(STATIONS.toReversed(), "up")];
  });
  const file: BoardFile = { line: "신분당선", source: BOARDS, collectedOn: new Date().toISOString().slice(0, 10), runs };
  await save(join(dir, "신분당선.json"), `${JSON.stringify(file, null, 1)}\n`);
  console.log(`신분당선: 역 ${STATIONS.length}곳`);
}

/** 한 줄이 "신사 방면 분들 | 시 | 광교 방면 분들"이다. 도중에 끝나는 열차에는 분 뒤에 "(정자)"가 붙는다. */
export function readBoard(page: string, caption: string): { up: string[]; down: string[] } {
  const from = page.indexOf(caption);
  const table = page.slice(from, page.indexOf("</table>", from));
  const rows = [...table.matchAll(/<td class="ar">(.*?)<\/td>\s*<td class="ac time">(\d+)<\/td>\s*<td class="al">(.*?)<\/td>/gs)];
  if (from < 0 || rows.length === 0) throw new Error(`${caption} 표가 없음`);
  const read = (cell: string, hour: number) =>
    [...cell.replace(/<[^>]+>/g, " ").matchAll(/(\d{2})\s*(\([^)]+\))?/g)].map(
      ([, minute, note = ""]) => `${String(hour < DAWN ? hour + 24 : hour).padStart(2, "0")}:${minute}${note}`
    );
  return {
    up: rows.flatMap(([, up, hour]) => read(up, Number(hour))),
    down: rows.flatMap(([, , hour, down]) => read(down, Number(hour)))
  };
}
