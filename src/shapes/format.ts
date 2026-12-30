import { fromDeltas, toDeltas } from "../network/format.ts";
import type { Point } from "../network/geo.ts";

/**
 * src/data/shapes의 파일. 이웃한 정류장 사이를 차가 지나는 선이다. 떠나는 정류장이 있는 칸마다 나눠 담아, 화면은 고른 길이 지나는 칸만 받는다.
 * pipeline/build/shapes.ts가 만든다.
 */
export interface ShapesFile {
  /** 떠나는 정류장. 앞 것과의 차이 */
  from: number[];
  /** 닿는 정류장. from과의 차이 */
  to: number[];
  /** [dx, dy, dx, dy, …] 단위는 1m다. 앞 점과의 차이로 적고, 첫 점은 앞줄의 끝에서 잰다. 이웃한 줄은 거의 이어져 있다. */
  lines: number[][];
}

/** 두 정류장 사이를 지나는 선 */
export interface Shape {
  from: number;
  to: number;
  path: Point[];
}

/** 한 칸의 한 변(m) */
const CELL = 8000;
export const shapeCell = ({ x, y }: Point) => `${Math.floor(x / CELL)}_${Math.floor(y / CELL)}`;

export function packShapes(shapes: readonly Shape[]): ShapesFile {
  let [beforeX, beforeY] = [0, 0];
  return {
    from: toDeltas(shapes.map(({ from }) => from)),
    to: shapes.map(({ from, to }) => to - from),
    lines: shapes.map(({ path }) =>
      path.flatMap((point) => {
        const [x, y] = [Math.round(point.x), Math.round(point.y)];
        const step = [x - beforeX, y - beforeY];
        [beforeX, beforeY] = [x, y];
        return step;
      })
    )
  };
}

export function unpackShapes({ from, to, lines }: ShapesFile): Shape[] {
  let [x, y] = [0, 0];
  return fromDeltas(from).map((stop, i) => {
    const path: Point[] = [];
    for (let at = 0; at < lines[i].length; at += 2) path.push({ x: (x += lines[i][at]), y: (y += lines[i][at + 1]) });
    return { from: stop, to: stop + to[i], path };
  });
}
