import { unpackShapes, type ShapesFile } from "../shapes/format.ts";
import { linkKey, type Shapes } from "../shapes/trace.ts";

/** 칸마다 한 파일이고, 작은 것도 코드에 섞지 않고 따로 둔다. */
const urls = import.meta.glob<string>("./shapes/*.json", { query: "?url&no-inline", import: "default", eager: true });

const asked = new Map<string, Promise<Shapes>>();

/** 한 칸의 정류장에서 떠나는 선들. 수도권 밖이라 자료가 없는 칸은 비어 있다. */
export function loadShapes(cell: string): Promise<Shapes> {
  let answer = asked.get(cell);
  if (!answer) {
    answer = fetchShapes(urls[`./shapes/${cell}.json`]);
    // 전파가 끊겨 못 받은 것은 다음에 다시 묻는다.
    answer.catch(() => asked.delete(cell));
    asked.set(cell, answer);
  }
  return answer;
}

async function fetchShapes(url: string | undefined): Promise<Shapes> {
  if (!url) return new Map();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`차가 지나는 선을 받지 못했다(${response.status})`);
  const file: ShapesFile = await response.json();
  return new Map(unpackShapes(file).map(({ from, to, path }) => [linkKey(from, to), path]));
}
