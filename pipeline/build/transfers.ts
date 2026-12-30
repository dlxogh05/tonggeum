import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseClock } from "./clock.ts";

/** 노선이 다른 두 승강장 사이를 걷는 시간. from과 to는 subway.ts의 역 id("3호선 신사")와 같다. */
export interface Transfer {
  from: string;
  to: string;
  seconds: number;
}

/** 서울교통공사 파일이 달리 부르는 노선 */
const RENAMED_LINES: Record<string, string> = { 국철: "수인분당선", 경원선: "1호선" };
/** 노선마다 이름이 다른 역 */
const RENAMED_STATIONS: Record<string, string> = { "7호선 총신대입구": "이수", "4호선 이수": "총신대입구" };

/** 서울교통공사가 잰 환승 거리를 1초에 1.2m로 걷는 시간. 1~8호선에서 갈아타는 역만 있다. */
export async function readTransfers(dir: string, stations: ReadonlySet<string>): Promise<Transfer[]> {
  const text = new TextDecoder("euc-kr").decode(await readFile(join(dir, "환승소요시간.csv")));
  const [, ...rows] = text.trim().split(/\r?\n/);
  const transfers = new Map<string, Transfer>();
  for (const row of rows) {
    const [, line, station, otherLine, , clock] = row.split(",");
    const name = station.replace(/역$/, "");
    const to = RENAMED_LINES[otherLine] ?? otherLine;
    const ids = [`${line}호선`, to].map((each) => `${each} ${RENAMED_STATIONS[`${each} ${name}`] ?? name}`).sort();
    if (ids[0] === ids[1]) continue;
    const lost = ids.find((id) => !stations.has(id));
    if (lost) throw new Error(`환승소요시간.csv: ${lost}역이 시각표에 없다`);
    // "02:13"은 2분 13초다.
    transfers.set(ids.join(), { from: ids[0], to: ids[1], seconds: parseClock(clock)! });
  }
  return [...transfers.values()];
}
