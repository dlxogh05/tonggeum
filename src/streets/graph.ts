import { distance, type Point } from "../network/geo.ts";
import { CELL, UNIT, wayKinds, type StreetTile, type WayKind } from "./format.ts";

/** 갈림길에서 갈림길까지 */
export interface Edge {
  kind: WayKind;
  name: string | null;
  path: readonly Point[];
  meters: number;
}

/** 갈림길에서 갈 수 있는 쪽. isBackward면 path를 거꾸로 간다. */
interface Way {
  edge: Edge;
  to: Junction;
  isBackward: boolean;
}

export interface Junction {
  ways: Way[];
}

/** 길 위의 한 자리 */
interface Foothold {
  edge: Edge;
  /** path의 시작부터 잰 거리 */
  at: number;
  /** 물은 곳에서 떨어진 거리 */
  away: number;
}

/**
 * 걷기에 얼마나 나쁜지. 1m를 이만큼으로 친다. 큰길은 찻길 한가운데에 그어져 있어서 옆의 보행로와 횡단보도를 고르게 한다.
 * 더 크게 하면 큰길 옆을 걸어도 되는데 뒷골목으로 들락거린다.
 */
const COST: Record<WayKind, number> = {
  큰길: 1.6,
  찻길: 1.2,
  골목: 1,
  보행로: 1,
  계단: 1.6,
  횡단보도: 1.1,
  "신호등 횡단보도": 1.1,
  "사유지 길": 3,
  자동차만: Infinity
};
/** 신호등을 한 번 기다리는 것은 이만큼(m) 더 걷는 것과 같다. */
const SIGNAL_COST = 25;
/** 직각으로 한 번 꺾는 것은 이만큼(m) 더 걷는 것과 같다. 뛰면서 폰을 봐야 하니 덜 꺾는 길이 낫다. */
const TURN_COST = 20;
/** 길에서 이만큼 넘게 떨어진 곳은 길에 잇지 않는다. */
const REACH = 250;
/** 물은 곳이 길에서 떨어진 만큼은 어떤 땅인지 몰라서 더 멀게 친다. */
const OFF_STREET = 2;

/** 가까운 길을 빨리 찾게 나눈 칸(m) */
const BUCKET = 60;

export interface Destination<Id> {
  id: Id;
  place: Point;
}

export interface Found<Id> {
  id: Id;
  /** 나선 곳에서 닿을 곳까지 */
  path: Point[];
  /** 차례로 지나는 길. from은 path에서 그 길이 시작하는 점, choices는 거기서 갈라지는 길의 수 */
  steps: { edge: Edge; from: number; choices: number }[];
}

/** 걸을 수 있는 길을 이은 것 */
export class StreetGraph {
  private readonly junctions = new Map<string, Junction>();
  private readonly ends = new Map<Edge, [Junction, Junction]>();
  private readonly buckets = new Map<string, Set<Edge>>();

  /** 받은 칸을 더한다. 칸이 달라도 같은 자리의 갈림길은 하나로 이어진다. */
  add(tile: StreetTile, column: number, row: number): void {
    for (const [kindIndex, nameIndex, ...line] of tile.ways) {
      const kind = wayKinds[kindIndex];
      if (kind === "자동차만") continue;
      const path = unpack(line, column, row);
      const edge: Edge = { kind, name: tile.names[nameIndex] ?? null, path, meters: lengthOf(path) };
      const ends: [Junction, Junction] = [this.junctionAt(path[0]), this.junctionAt(path.at(-1)!)];
      ends[0].ways.push({ edge, to: ends[1], isBackward: false });
      ends[1].ways.push({ edge, to: ends[0], isBackward: true });
      this.ends.set(edge, ends);
      for (const key of bucketsUnder(path)) {
        const bucket = this.buckets.get(key);
        if (bucket) bucket.add(edge);
        else this.buckets.set(key, new Set([edge]));
      }
    }
  }

  /** from에서 가장 덜 힘들게 닿는 곳까지의 길. 이어진 길이 없으면 null */
  find<Id>(from: Point, destinations: readonly Destination<Id>[]): Found<Id> | null {
    const start = this.footholdAt(from);
    if (!start) return null;
    const goals = destinations.flatMap((destination): Goal<Id>[] => {
      const foothold = this.footholdAt(destination.place);
      return foothold ? [{ destination, foothold }] : [];
    });

    /** 어느 길로 왔는지에 따라 꺾는 각이 달라서, 갈림길이 아니라 거기로 들어온 길마다 가장 덜 힘든 것을 남긴다. */
    const costs = new Map<Way, number>();
    const queue = new Queue<{ junction: Junction; arrival: Arrival }>();
    const arrive = (way: Way, arrival: Arrival) => {
      if (arrival.cost >= (costs.get(way) ?? Infinity)) return;
      costs.set(way, arrival.cost);
      queue.push({ junction: way.to, arrival }, arrival.cost);
    };
    let best: { goal: Goal<Id>; last: Arrival; cost: number } | null = null;
    const finish = (goal: Goal<Id>, last: Arrival) => {
      const cost = last.cost + goal.foothold.away * OFF_STREET;
      if (cost < (best?.cost ?? Infinity)) best = { goal, last, cost };
    };

    const leave = (to: number, choices = 0): Arrival => ({
      cost: costOf(start.edge, Math.abs(to - start.at)),
      before: null,
      step: { edge: start.edge, path: slice(start.edge.path, start.at, to), choices }
    });
    const [head, tail] = this.ends.get(start.edge)!;
    arrive(tail.ways.find(({ edge, isBackward }) => edge === start.edge && isBackward)!, leave(0));
    arrive(head.ways.find(({ edge, isBackward }) => edge === start.edge && !isBackward)!, leave(start.edge.meters));

    const goalsAt = new Map<Junction, { goal: Goal<Id>; from: number }[]>();
    for (const goal of goals) {
      const { edge, at } = goal.foothold;
      if (edge === start.edge) finish(goal, leave(at));
      this.ends.get(edge)!.forEach((junction, i) => {
        goalsAt.set(junction, [...(goalsAt.get(junction) ?? []), { goal, from: i === 0 ? 0 : edge.meters }]);
      });
    }

    for (let next = queue.pop(); next; next = queue.pop()) {
      const { junction, arrival: before } = next.item;
      if (next.cost >= ((best as { cost: number } | null)?.cost ?? Infinity)) break;
      const choices = junction.ways.length;
      for (const { goal, from: end } of goalsAt.get(junction) ?? []) {
        const { edge, at } = goal.foothold;
        const path = slice(edge.path, end, at);
        const cost = before.cost + turnCost(before.step.path, path) + costOf(edge, Math.abs(at - end));
        finish(goal, { cost, before, step: { edge, path, choices } });
      }
      for (const way of junction.ways) {
        const { edge, isBackward } = way;
        const path = isBackward ? edge.path.toReversed() : edge.path;
        const cost = before.cost + turnCost(before.step.path, path) + costOf(edge, edge.meters);
        arrive(way, { cost, before, step: { edge, path, choices } });
      }
    }
    return best && trace(from, best);
  }

  private junctionAt({ x, y }: Point): Junction {
    const key = `${Math.round(x / UNIT)},${Math.round(y / UNIT)}`;
    let junction = this.junctions.get(key);
    if (!junction) this.junctions.set(key, (junction = { ways: [] }));
    return junction;
  }

  /** 가장 가까운 길. 사유지 길은 다른 길이 멀 때만 고른다. */
  private footholdAt(place: Point): Foothold | null {
    let best: (Foothold & { cost: number }) | null = null;
    const [column, row] = [Math.floor(place.x / BUCKET), Math.floor(place.y / BUCKET)];
    for (let ring = 0; ring * BUCKET <= REACH; ring++) {
      if (best && best.away <= (ring - 1) * BUCKET) break;
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          for (const edge of this.buckets.get(`${column + dx},${row + dy}`) ?? []) {
            const { at, away } = nearestOn(edge.path, place);
            const cost = away * (edge.kind === "사유지 길" ? 2 : 1);
            if (away <= REACH && cost < (best?.cost ?? Infinity)) best = { edge, at, away, cost };
          }
        }
      }
    }
    return best;
  }
}

function turnCost(before: readonly Point[], after: readonly Point[]): number {
  const [a, b, c, d] = [before.at(-2)!, before.at(-1)!, after[0], after[1]];
  // 갈림길 바로 옆에서 나서면 첫 토막이 너무 짧아 방향을 알 수 없다.
  if (distance(a, b) < 1 || distance(c, d) < 1) return 0;
  const [into, out] = [{ x: b.x - a.x, y: b.y - a.y }, { x: d.x - c.x, y: d.y - c.y }];
  const angle = Math.atan2(into.x * out.y - into.y * out.x, into.x * out.x + into.y * out.y);
  return (Math.abs(angle) / (Math.PI / 2)) * TURN_COST;
}

/** 갈 곳과 거기서 가장 가까운 길 */
interface Goal<Id> {
  destination: Destination<Id>;
  foothold: Foothold;
}

interface Arrival {
  cost: number;
  before: Arrival | null;
  step: { edge: Edge; path: readonly Point[]; choices: number };
}

/** 닿은 곳에서 거꾸로 짚어 처음부터 이은 길을 만든다. */
function trace<Id>(from: Point, { goal, last }: { goal: Goal<Id>; last: Arrival }): Found<Id> {
  const steps: Arrival["step"][] = [];
  for (let arrival: Arrival | null = last; arrival; arrival = arrival.before) steps.unshift(arrival.step);
  const path = [from];
  const add = (point: Point) => {
    if (distance(path.at(-1)!, point) > 0.1) path.push(point);
  };
  const found = steps.map((step) => {
    add(step.path[0]);
    const start = path.length - 1;
    step.path.forEach(add);
    return { edge: step.edge, from: start, choices: step.choices };
  });
  add(goal.destination.place);
  return { id: goal.destination.id, path, steps: found };
}

const costOf = ({ kind }: Edge, meters: number) => meters * COST[kind] + (kind === "신호등 횡단보도" ? SIGNAL_COST : 0);

export function unpack(line: readonly number[], column: number, row: number): Point[] {
  let [x, y] = [column * CELL, row * CELL];
  const path: Point[] = [];
  for (let i = 0; i < line.length; i += 2) {
    x += line[i] * UNIT;
    y += line[i + 1] * UNIT;
    path.push({ x, y });
  }
  return path;
}

export function lengthOf(path: readonly Point[]): number {
  let meters = 0;
  for (let i = 1; i < path.length; i++) meters += distance(path[i - 1], path[i]);
  return meters;
}

/** 선에서 가장 가까운 자리. at은 선의 시작부터 잰 거리다. */
export function nearestOn(path: readonly Point[], place: Point, from = 0, to = Infinity): { at: number; away: number; point: Point } {
  let best = { at: from, away: Infinity, point: path[0] };
  let passed = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const meters = distance(a, b);
    if (passed + meters >= from && passed <= to && meters > 0) {
      const along = ((place.x - a.x) * (b.x - a.x) + (place.y - a.y) * (b.y - a.y)) / meters;
      const at = Math.min(Math.max(along, from - passed, 0), meters, to - passed);
      const point = { x: a.x + ((b.x - a.x) * at) / meters, y: a.y + ((b.y - a.y) * at) / meters };
      const away = distance(place, point);
      if (away < best.away) best = { at: passed + at, away, point };
    }
    passed += meters;
  }
  return best;
}

/** 선의 시작부터 at만큼 간 자리 */
export function pointAt(path: readonly Point[], at: number): Point {
  let left = Math.max(at, 0);
  for (let i = 1; i < path.length; i++) {
    const meters = distance(path[i - 1], path[i]);
    if (left <= meters && meters > 0) {
      const share = left / meters;
      return { x: path[i - 1].x + (path[i].x - path[i - 1].x) * share, y: path[i - 1].y + (path[i].y - path[i - 1].y) * share };
    }
    left -= meters;
  }
  return path.at(-1)!;
}

/** 선에서 from부터 to까지. to가 앞이면 거꾸로 간다. */
export function slice(path: readonly Point[], from: number, to: number): Point[] {
  if (from > to) return slice(path, to, from).reverse();
  const inside: Point[] = [];
  let passed = 0;
  for (let i = 1; i < path.length; i++) {
    passed += distance(path[i - 1], path[i]);
    if (passed > from && passed < to) inside.push(path[i]);
  }
  return [pointAt(path, from), ...inside, pointAt(path, to)];
}

function* bucketsUnder(path: readonly Point[]): Generator<string> {
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const pieces = Math.ceil(distance(a, b) / (BUCKET / 2)) || 1;
    for (let piece = 0; piece <= pieces; piece++) {
      const share = piece / pieces;
      yield `${Math.floor((a.x + (b.x - a.x) * share) / BUCKET)},${Math.floor((a.y + (b.y - a.y) * share) / BUCKET)}`;
    }
  }
}

/** 값이 작은 것부터 꺼내는 줄 */
class Queue<T> {
  private readonly heap: { item: T; cost: number }[] = [];

  push(item: T, cost: number): void {
    const { heap } = this;
    let at = heap.push({ item, cost }) - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (heap[parent].cost <= heap[at].cost) break;
      [heap[parent], heap[at]] = [heap[at], heap[parent]];
      at = parent;
    }
  }

  pop(): { item: T; cost: number } | undefined {
    const { heap } = this;
    const [top] = heap;
    const last = heap.pop();
    if (heap.length === 0 || !last) return top;
    heap[0] = last;
    for (let at = 0; ; ) {
      const [left, right] = [2 * at + 1, 2 * at + 2];
      let least = at;
      if (left < heap.length && heap[left].cost < heap[least].cost) least = left;
      if (right < heap.length && heap[right].cost < heap[least].cost) least = right;
      if (least === at) return top;
      [heap[at], heap[least]] = [heap[least], heap[at]];
      at = least;
    }
  }
}
