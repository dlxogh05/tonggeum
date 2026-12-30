import type { Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";

/** 차례로 지나는 정류장을 잇는 선 */
export type Trace = (run: readonly number[]) => Point[];

/** 두 정류장 사이를 차가 지나는 선. linkKey로 찾는다. */
export type Shapes = ReadonlyMap<string, readonly Point[]>;

export const linkKey = (from: number, to: number) => `${from}>${to}`;

/** 차가 지나는 도로나 철길을 따라 잇는다. 선을 모르는 데는 곧게 잇는다. */
export const traceAlong =
  (stops: Stops, shapes: Shapes): Trace =>
  (run) => {
    const [first, last] = [pointOf(stops, run[0]), pointOf(stops, run.at(-1)!)];
    const links = run.slice(1).map((to, i) => shapes.get(linkKey(run[i], to)) ?? [pointOf(stops, run[i]), pointOf(stops, to)]);
    // 선은 도로 가운데로 지나므로, 타고 내리는 정류장까지 이어 준다.
    return [first, ...links.flat(), last];
  };
