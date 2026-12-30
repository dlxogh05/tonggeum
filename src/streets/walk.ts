import { distance, type Point } from "../network/geo.ts";
import type { WayKind } from "./format.ts";
import { nearestOn, pointAt, type Destination, type Found, type StreetGraph } from "./graph.ts";

export type Side = "왼쪽" | "오른쪽" | "앞";

/** 길을 가다가 알려 줄 곳 */
export interface Turn {
  /** 길의 시작부터 잰 거리(m) */
  at: number;
  side: Side;
  /** 건너거나 오르내리면 무엇을. 꺾기만 하면 null */
  over: "횡단보도" | "신호등 횡단보도" | "계단" | null;
  /** 들어서는 길의 이름 */
  name: string | null;
  /** 건너거나 오르내리는 것이 끝나는 곳까지의 거리(m) */
  end?: number;
}

export interface Walk<Id = unknown> {
  id: Id;
  path: readonly Point[];
  meters: number;
  turns: readonly Turn[];
}

/** 이만큼은 틀어야 꺾는 것이다(도). */
const BEND = 40;
/** 꺾는 각은 앞뒤로 이만큼 떨어진 곳을 보고 잰다. 모퉁이에서 잘게 꺾인 것에 속지 않는다. */
const LOOK = 14;
/** 이보다 바로 이어지는 꺾기는 하나로 친다. */
const TOGETHER = 12;
/** 이 안에서 반대로 꺾으면 가던 쪽으로 돌아온 것이다. */
const JOG = 22;
const OVERS: readonly WayKind[] = ["횡단보도", "신호등 횡단보도", "계단"];

export function toWalk<Id>({ id, path, steps }: Found<Id>): Walk<Id> {
  const marks = [0];
  for (let i = 1; i < path.length; i++) marks.push(marks[i - 1] + distance(path[i - 1], path[i]));
  const meters = marks.at(-1)!;
  const turns: Turn[] = [];
  steps.forEach(({ edge, from, choices }, i) => {
    const at = marks[from];
    const over = OVERS.includes(edge.kind) ? (edge.kind as Turn["over"]) : null;
    const isNewOver = over !== null && (i === 0 || steps[i - 1].edge.kind !== edge.kind);
    const bend = bendAt(path, at);
    const side: Side = Math.abs(bend) < BEND ? "앞" : bend > 0 ? "왼쪽" : "오른쪽";
    const isTurn = side !== "앞" && choices > 2 && at - (turns.at(-1)?.at ?? -Infinity) > TOGETHER;
    if (isNewOver) {
      const after = steps.slice(i).find((step) => step.edge.kind !== edge.kind);
      turns.push({ at, side, over, name: null, end: after ? marks[after.from] : meters });
    } else if (isTurn && over === null) turns.push({ at, side, over, name: nameAhead(steps, i) });
  });
  return { id, path, meters, turns: withoutJogs(turns).filter(({ at }) => meters - at > 3) };
}

/** 옆으로 비켰다가 바로 가던 쪽으로 돌아오는 것은 꺾는 것이 아니다. */
function withoutJogs(turns: readonly Turn[]): Turn[] {
  const kept: Turn[] = [];
  for (const turn of turns) {
    const before = kept.at(-1);
    const isBack = before && !before.over && !turn.over && turn.at - before.at < JOG && turn.side !== before.side;
    if (isBack) kept.pop();
    else kept.push(turn);
  }
  return kept;
}

/** 이름 없는 짧은 토막을 지나 곧 이름 있는 길로 들어서면 그 이름을 쓴다. */
function nameAhead(steps: Found<unknown>["steps"], from: number): string | null {
  let passed = 0;
  for (const { edge } of steps.slice(from)) {
    if (edge.name) return edge.name;
    passed += edge.meters;
    if (passed > LOOK) return null;
  }
  return null;
}

/** 그 자리에서 트는 각(도). 왼쪽이 양수 */
function bendAt(path: readonly Point[], at: number): number {
  const [before, here, after] = [pointAt(path, at - LOOK), pointAt(path, at), pointAt(path, at + LOOK)];
  if (distance(before, here) < 2 || distance(here, after) < 2) return 0;
  return turnBetween(directionOf(before, here), directionOf(here, after));
}

/** 북쪽에서 시계 방향으로 잰 방향(도) */
export const directionOf = (from: Point, to: Point) => (Math.atan2(to.x - from.x, to.y - from.y) * 180) / Math.PI;

/** 한 방향에서 다른 방향으로 도는 각. 왼쪽이 양수이고 -180~180 */
export const turnBetween = (from: number, to: number) => ((from - to + 540) % 360) - 180;

export interface Progress {
  /** 길의 시작부터 온 거리 */
  at: number;
  /** 길에서 벗어난 거리 */
  away: number;
  /** 남은 거리. 길에서 벗어난 만큼을 더한다. */
  left: number;
  /** 앞으로 알려 줄 것들 */
  ahead: readonly Turn[];
}

/** 위치가 흔들려 조금 뒤로 가거나, 한 번에 이만큼까지는 앞으로 갈 수 있다. */
const BACK = 40;
const FORTH = 120;
/** 가던 자리 둘레에서 이만큼 안에 없으면 길 전체에서 다시 찾는다. */
const LOST = 40;
/** 갈림길을 이만큼 지나야 지난 것이다. */
const PASSED = 4;

/** 길의 어디까지 왔는지. before는 바로 앞에 온 거리다. 되돌아오는 길에서 엉뚱한 쪽에 붙지 않게 그 둘레부터 본다. */
export function follow({ path, meters, turns }: Walk, place: Point, before: number): Progress {
  const near = nearestOn(path, place, before - BACK, before + FORTH);
  const { at, away } = near.away <= LOST ? near : nearestOn(path, place);
  return { at, away, left: meters - at + away, ahead: turns.filter((turn) => turn.at > at - PASSED) };
}

/** 가고 있는 길과 어디까지 왔는지 */
export interface Going<Id = unknown> {
  walk: Walk<Id>;
  progress: Progress;
  /** 길에서 벗어난 채로 위치를 몇 번 이어서 쟀는지 */
  strays: number;
}

/** 이만큼(m) 벗어난 위치가 이만큼 이어지면 다른 길로 간 것이다. */
const STRAY = 35;
const STRAYS = 3;

/** 위치를 새로 쟀을 때 가던 길을 따라가거나, 벗어났으면 거기서 다시 찾는다. */
export function goOn<Id>(
  before: Going<Id> | null,
  graph: StreetGraph,
  { place, accuracy }: { place: Point; accuracy: number },
  destinations: readonly Destination<Id>[]
): Going<Id> | null {
  if (before) {
    const progress = follow(before.walk, place, before.progress.at);
    const strays = progress.away > Math.max(STRAY, accuracy) ? before.strays + 1 : 0;
    if (strays < STRAYS) return { walk: before.walk, progress, strays };
  }
  const found = graph.find(place, destinations);
  if (!found) return before;
  const walk = toWalk(found);
  return { walk, progress: follow(walk, place, 0), strays: 0 };
}
