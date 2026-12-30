import { distance, type Point } from "../../src/network/geo.ts";
import { lengthOf, nearestOn, slice } from "../../src/streets/graph.ts";

/** 갈림길에서 갈림길까지의 도로나 철길 */
export interface Track {
  path: readonly Point[];
  /** 그은 쪽으로 갈 때와 거꾸로 갈 때 1m를 얼마로 치는지. 차가 다니기 좋은 길이 1이다. */
  along: number;
  against: number;
}

/** 정류장 옆의 길 위의 한 자리 */
export interface Foothold {
  edge: number;
  /** 길의 시작부터 잰 거리(m) */
  at: number;
  /** 정류장에서 떨어진 거리(m) */
  away: number;
  point: Point;
}

/** 가까운 길을 빨리 찾게 나눈 칸(m) */
const BUCKET = 100;
/** 두 정수를 열쇠 하나로 합친다. */
const pairKey = (a: number, b: number) => (a + 2 ** 20) * 2 ** 21 + (b + 2 ** 20);
/** 갈림길의 자리를 0.5m로 맞춘다. 골목 자료의 단위와 같다. */
const nodeKey = ({ x, y }: Point) => (Math.round(x * 2) + 2 ** 24) * 2 ** 25 + (Math.round(y * 2) + 2 ** 24);

/** 차가 다니는 선을 이은 그물. 정류장 사이를 어디로 지나는지 찾는다. */
export class TrackGraph {
  private readonly tracks: readonly Track[];
  private readonly meters: Float64Array;
  /** 길마다의 두 끝. e번 길은 ends[2e]에서 ends[2e + 1]로 그었다. */
  private readonly ends: Int32Array;
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  /** n번 갈림길에서 나가는 쪽은 ways[start[n]]부터다. 길 번호의 두 배이고, 거꾸로 가면 1을 더한다. */
  private readonly start: Int32Array;
  private readonly ways: Int32Array;
  private readonly buckets = new Map<number, number[]>();
  /** 가장 다니기 좋은 길에서 1m를 치는 값 */
  private readonly least: number;

  /** 갈림길마다 지금 찾는 데서 여기까지의 힘과, 어느 쪽으로 왔는지. round가 다르면 앞서 찾을 때 남은 값이다. */
  private readonly costs: Float64Array;
  private readonly cameBy: Int32Array;
  private readonly rounds: Int32Array;
  private round = 0;

  constructor(tracks: readonly Track[]) {
    this.tracks = tracks;
    this.meters = Float64Array.from(tracks, ({ path }) => lengthOf(path));
    const nodes = new Map<number, number>();
    const places: Point[] = [];
    this.ends = Int32Array.from(
      tracks.flatMap(({ path }) =>
        [path[0], path.at(-1)!].map((place) => {
          const key = nodeKey(place);
          if (!nodes.has(key)) nodes.set(key, places.push(place) - 1);
          return nodes.get(key)!;
        })
      )
    );
    this.x = Float64Array.from(places, ({ x }) => x);
    this.y = Float64Array.from(places, ({ y }) => y);

    this.start = new Int32Array(places.length + 1);
    for (const node of this.ends) this.start[node + 1]++;
    for (let node = 0; node < places.length; node++) this.start[node + 1] += this.start[node];
    this.ways = new Int32Array(this.ends.length);
    const next = this.start.slice();
    this.ends.forEach((node, way) => (this.ways[next[node]++] = way));

    tracks.forEach(({ path }, edge) => {
      for (const key of new Set(bucketsUnder(path))) {
        const bucket = this.buckets.get(key);
        if (bucket) bucket.push(edge);
        else this.buckets.set(key, [edge]);
      }
    });
    this.least = tracks.reduce((least, { along }) => Math.min(least, along), Infinity);
    this.costs = new Float64Array(places.length);
    this.cameBy = new Int32Array(places.length);
    this.rounds = new Int32Array(places.length);
  }

  /** reach(m) 안에 있는 길마다 가장 가까운 자리. 가까운 것부터 */
  near(place: Point, reach: number): Foothold[] {
    const edges = new Set<number>();
    for (let column = Math.floor((place.x - reach) / BUCKET); column <= Math.floor((place.x + reach) / BUCKET); column++) {
      for (let row = Math.floor((place.y - reach) / BUCKET); row <= Math.floor((place.y + reach) / BUCKET); row++) {
        for (const edge of this.buckets.get(pairKey(column, row)) ?? []) edges.add(edge);
      }
    }
    return [...edges]
      .map((edge) => ({ edge, ...nearestOn(this.tracks[edge].path, place) }))
      .filter(({ away }) => away <= reach)
      .sort((a, b) => a.away - b.away);
  }

  /** from에서 goals까지 가는 데 드는 힘. farthest를 넘으면 Infinity */
  measure(from: Foothold, goals: readonly Foothold[], farthest: number): number[] {
    return this.search(from, goals, farthest).map(({ cost }) => cost);
  }

  /** from에서 goal까지 지나는 선. farthest 안에 닿지 않으면 null */
  trace(from: Foothold, goal: Foothold, farthest: number): Point[] | null {
    const [{ cost, end }] = this.search(from, [goal], farthest);
    if (cost === Infinity) return null;
    const { tracks, meters, ends } = this;
    if (end === null) return slice(tracks[from.edge].path, from.at, goal.at);
    const pieces = [slice(tracks[goal.edge].path, end === 0 ? 0 : meters[goal.edge], goal.at)];
    let node = ends[goal.edge * 2 + end];
    for (let way = this.cameBy[node]; way >= 0; way = this.cameBy[node]) {
      const { path } = tracks[way >> 1];
      pieces.push(way & 1 ? path.toReversed() : [...path]);
      node = ends[way];
    }
    // 맨 처음에는 -1이나 -2로, 어느 끝으로 나섰는지 적혀 있다.
    pieces.push(slice(tracks[from.edge].path, from.at, this.cameBy[node] === -1 ? 0 : meters[from.edge]));
    return pieces.reverse().flat();
  }

  /** goals마다 드는 힘과, 그 길의 어느 끝으로 들어섰는지. 갈림길을 거치지 않으면 null */
  private search(from: Foothold, goals: readonly Foothold[], farthest: number): { cost: number; end: 0 | 1 | null }[] {
    const { tracks, meters, ends, start, ways, costs, cameBy, rounds, x, y } = this;
    const round = ++this.round;
    const found = goals.map((goal): { cost: number; end: 0 | 1 | null } => {
      if (goal.edge !== from.edge) return { cost: Infinity, end: null };
      const { along, against } = tracks[from.edge];
      return { cost: goal.at >= from.at ? (goal.at - from.at) * along : (from.at - goal.at) * against, end: null };
    });
    /** 갈 곳이 모두 드는 동그라미. 남은 거리는 아무리 적어도 거기까지의 직선이다. */
    const middle = goals[0].point;
    const radius = Math.max(...goals.map(({ point }) => distance(point, middle)));
    const left = (node: number) => Math.max(Math.hypot(middle.x - x[node], middle.y - y[node]) - radius, 0) * this.least;
    const queue = new Queue();
    const arrive = (node: number, cost: number, way: number) => {
      if (rounds[node] === round && costs[node] <= cost) return;
      rounds[node] = round;
      costs[node] = cost;
      cameBy[node] = way;
      queue.push({ node, cost, guess: cost + left(node) });
    };
    const first = tracks[from.edge];
    arrive(ends[from.edge * 2], from.at * first.against, -1);
    arrive(ends[from.edge * 2 + 1], (meters[from.edge] - from.at) * first.along, -2);

    const goalsAt = new Map<number, { goal: number; end: 0 | 1 }[]>();
    goals.forEach(({ edge }, goal) => {
      for (const end of [0, 1] as const) {
        const node = ends[edge * 2 + end];
        goalsAt.set(node, [...(goalsAt.get(node) ?? []), { goal, end }]);
      }
    });

    /** 이 힘을 넘으면 더 찾을 것이 없다. */
    let until = farthest;
    for (let next = queue.pop(); next && next.guess < until; next = queue.pop()) {
      const { node, cost } = next;
      if (cost > costs[node]) continue;
      const near = goalsAt.get(node);
      if (near) {
        for (const { goal, end } of near) {
          const { edge, at } = goals[goal];
          const whole = cost + (end === 0 ? at * tracks[edge].along : (meters[edge] - at) * tracks[edge].against);
          if (whole < found[goal].cost) found[goal] = { cost: whole, end };
        }
        until = Math.min(farthest, Math.max(...found.map((each) => each.cost)));
      }
      for (let i = start[node]; i < start[node + 1]; i++) {
        const way = ways[i];
        const edge = way >> 1;
        const isBackward = (way & 1) === 1;
        arrive(ends[way ^ 1], cost + meters[edge] * (isBackward ? tracks[edge].against : tracks[edge].along), way);
      }
    }
    return found.map((each) => (each.cost > farthest ? { cost: Infinity, end: null } : each));
  }
}

function* bucketsUnder(path: readonly Point[]): Generator<number> {
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const pieces = Math.ceil(distance(a, b) / (BUCKET / 4)) || 1;
    for (let piece = 0; piece <= pieces; piece++) {
      const share = piece / pieces;
      yield pairKey(Math.floor((a.x + (b.x - a.x) * share) / BUCKET), Math.floor((a.y + (b.y - a.y) * share) / BUCKET));
    }
  }
}

interface Item {
  node: number;
  cost: number;
  /** 여기를 지나 닿는 데 드는 힘의 어림 */
  guess: number;
}

/** guess가 작은 것부터 꺼내는 줄 */
class Queue {
  private readonly heap: Item[] = [];

  push(item: Item): void {
    const { heap } = this;
    let at = heap.push(item) - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (heap[parent].guess <= item.guess) break;
      heap[at] = heap[parent];
      at = parent;
    }
    heap[at] = item;
  }

  pop(): Item | undefined {
    const { heap } = this;
    const [top] = heap;
    const last = heap.pop();
    if (heap.length === 0 || !last) return top;
    let at = 0;
    for (let child = 1; child < heap.length; child = 2 * at + 1) {
      if (child + 1 < heap.length && heap[child + 1].guess < heap[child].guess) child++;
      if (heap[child].guess >= last.guess) break;
      heap[at] = heap[child];
      at = child;
    }
    heap[at] = last;
    return top;
  }
}
