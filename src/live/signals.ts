import type { CrossroadsFile } from "../network/format.ts";
import { distance, type Point } from "../network/geo.ts";
import { directionOf, turnBetween } from "../streets/walk.ts";
import type { LiveSignal, LiveSignals, SignalSide } from "./live.ts";

/** 걸어갈 횡단보도. 건너기 시작하는 곳에서 다 건넌 곳까지 */
export interface Crossing {
  from: Point;
  to: Point;
}

/** 횡단보도 가운데에서 이만큼(m) 안에 있는 교차로의 신호등이다. */
const NEAR = 45;

/** 그 횡단보도가 있는 교차로 */
export function crossroadOf({ from, to }: Crossing, crossroads: CrossroadsFile): { id: number; place: Point } | null {
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  let best: { id: number; place: Point; away: number } | null = null;
  for (const [id, x, y] of crossroads) {
    const away = distance(middle, { x, y });
    if (away <= (best?.away ?? NEAR)) best = { id, place: { x, y }, away };
  }
  return best;
}

/** 이름에 붙은 방향(도). 북쪽에서 시계 방향으로 잰다. */
const BEARINGS = Object.entries({ nt: 0, ne: 45, et: 90, se: 135, st: 180, sw: 225, wt: 270, nw: 315 }) as [SignalSide, number][];
/** 횡단보도가 놓인 방향이 이름의 방향과 이만큼(도)까지 달라도 같은 것으로 본다. */
const TILT = 35;
/** 교차로가 가는 길에서 이만큼(m)도 비켜 있지 않으면 길 가운데의 횡단보도라 어느 쪽인지 가릴 수 없다. */
const MIDDLE = 6;

/**
 * 교차로의 보행 신호 가운데 그 횡단보도의 것. 가릴 수 없으면 null
 * 신호의 이름은 나란히 가는 차가 오는 쪽이고, 횡단보도는 그 차의 오른쪽에 있다(docs/data.md).
 * 그러니 교차로를 왼쪽에 두고 건너면 등 뒤에서, 오른쪽에 두고 건너면 앞에서 오는 차와 이름이 같다.
 */
export function signalOf({ from, to }: Crossing, crossroad: Point, signals: LiveSignals["signals"]): LiveSignal | null {
  const heading = directionOf(from, to);
  const facing = (bearing: number) => {
    const near = BEARINGS.filter(([side]) => signals[side]).map(([side, each]) => ({ side, off: Math.abs(turnBetween(each, bearing)) }));
    const best = near.sort((a, b) => a.off - b.off).at(0);
    return best && best.off <= TILT ? signals[best.side]! : null;
  };
  const [ahead, behind] = [facing(heading), facing(heading + 180)];
  const left = ((to.x - from.x) * (crossroad.y - from.y) - (to.y - from.y) * (crossroad.x - from.x)) / distance(from, to);
  if (Math.abs(left) >= MIDDLE) return left > 0 ? behind : ahead;
  return ahead && behind ? null : (ahead ?? behind);
}
