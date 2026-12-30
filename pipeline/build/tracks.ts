import type { Point } from "../../src/network/geo.ts";

/** data/tracks.json. 골목 자료(public/streets)에 없는, 차가 지나는 선을 이을 때 쓸 것. pipeline/streets.ts가 만든다. */
export interface TracksFile {
  /** 칸마다 그은 쪽으로만 다니는 길. ways에서의 순번을 앞 것과의 차이로 적는다. */
  oneways: Record<string, number[]>;
  /** 골목 자료의 칸 밖에 있는 빠른 길. [그은 쪽으로만 다니면 1, ...선] */
  highways: number[][];
  railways: number[][];
}

/** 선의 단위(m). 골목 자료와 같아야 길이 이어진다. */
const UNIT = 0.5;

/** [x, y, 다음 점까지의 dx, dy, …] */
export function packTrack(line: readonly Point[]): number[] {
  let [beforeX, beforeY] = [0, 0];
  return line.flatMap((point) => {
    const [x, y] = [Math.round(point.x / UNIT), Math.round(point.y / UNIT)];
    const step = [x - beforeX, y - beforeY];
    [beforeX, beforeY] = [x, y];
    return step;
  });
}

export function unpackTrack(line: readonly number[]): Point[] {
  let [x, y] = [0, 0];
  const path: Point[] = [];
  for (let i = 0; i < line.length; i += 2) {
    x += line[i] * UNIT;
    y += line[i + 1] * UNIT;
    path.push({ x, y });
  }
  return path;
}
