import type { Point } from "../network/geo.ts";
import { cellOf, tileName, type StreetTile } from "./format.ts";

export interface PlacedTile {
  column: number;
  row: number;
  tile: StreetTile;
}

/** 길이 돌아가는 것과 긴 역의 출구까지 넣어 이만큼(m) 넓게 받는다. */
const MARGIN = 450;

const asked = new Map<string, Promise<PlacedTile | null>>();

/** 점들이 다 드는 칸들. 정류장이 없는 외딴 칸은 자료가 없다. */
export async function loadStreets(places: readonly Point[], margin = MARGIN): Promise<PlacedTile[]> {
  const columns = places.flatMap(({ x }) => [cellOf(x - margin), cellOf(x + margin)]);
  const rows = places.flatMap(({ y }) => [cellOf(y - margin), cellOf(y + margin)]);
  const tiles: Promise<PlacedTile | null>[] = [];
  for (let column = Math.min(...columns); column <= Math.max(...columns); column++) {
    for (let row = Math.min(...rows); row <= Math.max(...rows); row++) tiles.push(loadTile(column, row));
  }
  return (await Promise.all(tiles)).filter((tile) => tile !== null);
}

export function loadTile(column: number, row: number): Promise<PlacedTile | null> {
  const name = tileName(column, row);
  let answer = asked.get(name);
  if (!answer) {
    answer = fetchTile(name).then((tile) => tile && { column, row, tile });
    // 전파가 끊겨 못 받은 것은 다음에 다시 묻는다.
    answer.catch(() => asked.delete(name));
    asked.set(name, answer);
  }
  return answer;
}

async function fetchTile(name: string): Promise<StreetTile | null> {
  const response = await fetch(`${import.meta.env.BASE_URL}streets/${name}.json`);
  // 없는 칸이면 배포한 곳은 404를, 개발 서버는 첫 화면을 준다.
  if (response.status === 404 || response.headers.get("content-type")?.includes("html")) return null;
  if (!response.ok) throw new Error(`골목 자료 ${name}을 받지 못했다(${response.status})`);
  return response.json();
}
