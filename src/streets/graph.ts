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
  /** 여기서 갈 수 있는 길을 모두 더한 길이(m). 아직 세지 않았으면 0 */
  connected: number;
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

/** 이어진 길이 모두 이만큼(m)도 안 되면 다른 길과 끊긴 조각이다. 담장 안의 길처럼 이을 데가 자료에 빠져 있다. */
const ISLAND = 3000;

/** 가까운 길을 빨리 찾게 나눈 칸(m) */
const BUCKET = 60;
/** 두 정수를 열쇠 하나로 합친다. 글자로 합치는 것보다 빠르다. */
const pairKey = (a: number, b: number) => (a + 2 ** 21) * 2 ** 22 + (b + 2 ** 21);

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

/** 한 곳까지 걷는 거리(m)와 도중에 기다릴 신호등의 수 */
export interface Stretch {
  meters: number;
  signals: number;
}

/** 걸을 수 있는 길을 이은 것 */
export class StreetGraph {
  private readonly junctions = new Map<number, Junction>();
  private readonly ends = new Map<Edge, [Junction, Junction]>();
  private readonly buckets = new Map<number, Edge[]>();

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
        if (!bucket) this.buckets.set(key, [edge]);
        else if (bucket.at(-1) !== edge) bucket.push(edge);
      }
    }
  }

  /** 가장 덜 힘들게 닿는 곳까지의 길. from이 여럿이면(역의 출구) 가장 나은 데서 나선다. 이어진 길이 없으면 null */
  find<Id>(from: Point | readonly Point[], destinations: readonly Destination<Id>[]): Found<Id> | null {
    const [best] = this.search([from].flat(), [destinations]);
    return best && trace(best);
  }

  /**
   * 한 곳에서 여러 곳까지 한 번에 잰다. 들고나는 자리가 여럿이면(역의 출구) 가장 덜 힘든 데로 간다.
   * 덜 힘든 길이 farthest(m)를 넘거나 이어진 길이 없으면 null
   */
  measure(from: readonly Point[], places: readonly (readonly Point[])[], farthest: number): (Stretch | null)[] {
    const found = this.search(from, places.map((ways) => ways.map((place) => ({ id: null, place }))), farthest);
    return found.map((best) => best && stretchOf(best));
  }

  /** 묶음마다 그 가운데 가장 덜 힘들게 닿는 곳 */
  private search<Id>(
    from: readonly Point[],
    groups: readonly (readonly Destination<Id>[])[],
    farthest = Infinity
  ): (Best<Id> | null)[] {
    const best = groups.map((): Best<Id> | null => null);
    const goals = groups.flatMap((destinations, group) =>
      destinations.flatMap((destination): Goal<Id>[] => {
        const foothold = this.footholdAt(destination.place);
        return foothold ? [{ destination, foothold, group }] : [];
      })
    );

    /** 어느 길로 왔는지에 따라 꺾는 각이 달라서, 갈림길이 아니라 거기로 들어온 길마다 가장 덜 힘든 것을 남긴다. */
    const costs = new Map<Way, number>();
    const queue = new Queue<{ junction: Junction; arrival: Arrival }>();
    const arrive = (way: Way, arrival: Arrival) => {
      if (arrival.cost >= (costs.get(way) ?? Infinity)) return;
      costs.set(way, arrival.cost);
      queue.push({ junction: way.to, arrival }, arrival.cost);
    };
    /** 아직 더 나아질 수 있는 가장 먼 묶음까지의 힘 */
    let until = farthest;
    const finish = (goal: Goal<Id>, last: Arrival) => {
      const cost = last.cost + goal.foothold.away * OFF_STREET;
      if (cost >= (best[goal.group]?.cost ?? Infinity)) return;
      best[goal.group] = { goal, last, cost };
      until = best.reduce((most, one) => Math.max(most, one?.cost ?? Infinity), 0);
    };

    const starts = from.flatMap((place) => {
      const start = this.footholdAt(place);
      return start ? [{ place, ...start }] : [];
    });
    for (const { place, edge, at } of starts) {
      const leave = (to: number): Arrival => ({
        cost: costOf(edge, Math.abs(to - at)),
        before: null,
        from: place,
        step: { edge, path: slice(edge.path, at, to), choices: 0 }
      });
      const [head, tail] = this.ends.get(edge)!;
      arrive(tail.ways.find((way) => way.edge === edge && way.isBackward)!, leave(0));
      arrive(head.ways.find((way) => way.edge === edge && !way.isBackward)!, leave(edge.meters));
      for (const goal of goals) if (goal.foothold.edge === edge) finish(goal, leave(goal.foothold.at));
    }

    const goalsAt = new Map<Junction, { goal: Goal<Id>; from: number }[]>();
    for (const goal of goals) {
      const { edge } = goal.foothold;
      this.ends.get(edge)!.forEach((junction, i) => {
        goalsAt.set(junction, [...(goalsAt.get(junction) ?? []), { goal, from: i === 0 ? 0 : edge.meters }]);
      });
    }

    for (let next = queue.pop(); next; next = queue.pop()) {
      const { junction, arrival: before } = next.item;
      if (next.cost >= Math.min(until, farthest)) break;
      const choices = junction.ways.length;
      for (const { goal, from: end } of goalsAt.get(junction) ?? []) {
        const { edge, at } = goal.foothold;
        const path = slice(edge.path, end, at);
        const cost = before.cost + turnCost(before.step.path, path) + costOf(edge, Math.abs(at - end));
        finish(goal, { cost, before, from: before.from, step: { edge, path, choices } });
      }
      for (const way of junction.ways) {
        const { edge, isBackward } = way;
        const path = isBackward ? edge.path.toReversed() : edge.path;
        const cost = before.cost + turnCost(before.step.path, path) + costOf(edge, edge.meters);
        arrive(way, { cost, before, from: before.from, step: { edge, path, choices } });
      }
    }
    return best;
  }

  private junctionAt({ x, y }: Point): Junction {
    const key = pairKey(Math.round(x / UNIT), Math.round(y / UNIT));
    let junction = this.junctions.get(key);
    if (!junction) this.junctions.set(key, (junction = { ways: [], connected: 0 }));
    return junction;
  }

  /** 다른 길과 끊긴 조각인지 */
  private isIsland(edge: Edge): boolean {
    const [start] = this.ends.get(edge)!;
    if (start.connected === 0) {
      const reached = new Set([start]);
      let connected = 0;
      for (const { ways } of reached) {
        for (const { edge, to } of ways) {
          connected += edge.meters / 2;
          reached.add(to);
        }
      }
      for (const junction of reached) junction.connected = connected;
    }
    return start.connected < ISLAND;
  }

  /** 가장 가까운 길. 사유지 길과 끊긴 조각은 다른 길이 멀 때만 고른다. */
  private footholdAt(place: Point): Foothold | null {
    let best: (Foothold & { cost: number }) | null = null;
    const [column, row] = [Math.floor(place.x / BUCKET), Math.floor(place.y / BUCKET)];
    for (let ring = 0; ring * BUCKET <= REACH; ring++) {
      if (best && best.cost <= (ring - 1) * BUCKET) break;
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          for (const edge of this.buckets.get(pairKey(column + dx, row + dy)) ?? []) {
            const { at, away } = nearestOn(edge.path, place);
            if (away > REACH || away >= (best?.cost ?? Infinity)) continue;
            const cost = away * (edge.kind === "사유지 길" ? 2 : 1) + (this.isIsland(edge) ? REACH : 0);
            if (cost < (best?.cost ?? Infinity)) best = { edge, at, away, cost };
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
  group: number;
}

interface Best<Id> {
  goal: Goal<Id>;
  last: Arrival;
  cost: number;
}

interface Arrival {
  cost: number;
  before: Arrival | null;
  /** 나선 곳 */
  from: Point;
  step: { edge: Edge; path: readonly Point[]; choices: number };
}

function stretchOf({ goal, last }: Best<unknown>): Stretch {
  let meters = distance(last.step.path.at(-1)!, goal.destination.place);
  let signals = 0;
  for (let arrival: Arrival | null = last; arrival; arrival = arrival.before) {
    const { step, before } = arrival;
    meters += lengthOf(step.path) + (before ? 0 : distance(last.from, step.path[0]));
    if (step.edge.kind === "신호등 횡단보도" && before?.step.edge.kind !== "신호등 횡단보도") signals++;
  }
  return { meters, signals };
}

/** 닿은 곳에서 거꾸로 짚어 처음부터 이은 길을 만든다. */
function trace<Id>({ goal, last }: Best<Id>): Found<Id> {
  const steps: Arrival["step"][] = [];
  for (let arrival: Arrival | null = last; arrival; arrival = arrival.before) steps.unshift(arrival.step);
  const path = [last.from];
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
  // 바로 그 자리에서 타면 길이가 0인 길이 된다.
  let best = { at: Math.max(from, 0), away: from <= 0 ? distance(place, path[0]) : Infinity, point: path[0] };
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

function* bucketsUnder(path: readonly Point[]): Generator<number> {
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const pieces = Math.ceil(distance(a, b) / (BUCKET / 2)) || 1;
    for (let piece = 0; piece <= pieces; piece++) {
      const share = piece / pieces;
      yield pairKey(Math.floor((a.x + (b.x - a.x) * share) / BUCKET), Math.floor((a.y + (b.y - a.y) * share) / BUCKET));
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
