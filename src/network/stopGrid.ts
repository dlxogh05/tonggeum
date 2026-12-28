import type { Point } from "./geo.ts";

const CELL_METERS = 400;

/** 정류장을 네모 칸에 나눠 담아, 어떤 점 가까이에 있는 것만 빨리 찾는다. */
export class StopGrid {
  private readonly west: number;
  private readonly south: number;
  private readonly columns: number;
  private readonly rows: number;
  /** c번 칸에 든 정류장은 members[start[c]]부터 members[start[c + 1] - 1]까지다. */
  private readonly start: Int32Array;
  private readonly members: Int32Array;
  /** members와 같은 순서로 놓은 자리. 이웃을 차례로 훑을 때 메모리를 건너뛰지 않는다. */
  private readonly x: Float32Array;
  private readonly y: Float32Array;

  constructor(x: Float32Array, y: Float32Array) {
    const [west, east] = rangeOf(x);
    const [south, north] = rangeOf(y);
    this.west = west;
    this.south = south;
    this.columns = this.columnOf(Math.max(east, west)) + 1;
    this.rows = this.rowOf(Math.max(north, south)) + 1;

    const cellOf = (stop: number) => this.rowOf(y[stop]) * this.columns + this.columnOf(x[stop]);
    this.start = new Int32Array(this.columns * this.rows + 1);
    for (let stop = 0; stop < x.length; stop++) this.start[cellOf(stop) + 1]++;
    for (let cell = 0; cell < this.columns * this.rows; cell++) this.start[cell + 1] += this.start[cell];
    this.members = new Int32Array(x.length);
    this.x = new Float32Array(x.length);
    this.y = new Float32Array(x.length);
    const next = this.start.slice();
    for (let stop = 0; stop < x.length; stop++) {
      const slot = next[cellOf(stop)]++;
      this.members[slot] = stop;
      this.x[slot] = x[stop];
      this.y[slot] = y[stop];
    }
  }

  within({ x, y }: Point, meters: number): number[] {
    const found: number[] = [];
    this.forEachWithin(x, y, meters, (stop) => found.push(stop));
    return found;
  }

  /** (x, y)에서 meters 안에 있는 정류장마다 거리와 함께 visit을 부른다. */
  forEachWithin(x: number, y: number, meters: number, visit: (stop: number, distance: number) => void): void {
    const limit = meters * meters;
    const left = Math.max(this.columnOf(x - meters), 0);
    const right = Math.min(this.columnOf(x + meters), this.columns - 1);
    const top = Math.min(this.rowOf(y + meters), this.rows - 1);
    for (let row = Math.max(this.rowOf(y - meters), 0); row <= top; row++) {
      // 한 줄에서 이웃한 칸은 members에도 이어서 들어 있다.
      const from = this.start[row * this.columns + left];
      const to = this.start[row * this.columns + Math.max(right, left - 1) + 1];
      for (let i = from; i < to; i++) {
        const dx = this.x[i] - x;
        const dy = this.y[i] - y;
        const squared = dx * dx + dy * dy;
        if (squared <= limit) visit(this.members[i], Math.sqrt(squared));
      }
    }
  }

  private columnOf(x: number): number {
    return Math.floor((x - this.west) / CELL_METERS);
  }

  private rowOf(y: number): number {
    return Math.floor((y - this.south) / CELL_METERS);
  }
}

/** 가장 작은 값과 가장 큰 값 */
function rangeOf(values: Float32Array): [least: number, most: number] {
  let least = Infinity;
  let most = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (values[i] < least) least = values[i];
    if (values[i] > most) most = values[i];
  }
  return [least, most];
}
