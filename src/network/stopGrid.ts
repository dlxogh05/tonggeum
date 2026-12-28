import type { Point } from "./geo.ts";

const CELL_METERS = 400;

/** 정류장을 네모 칸에 나눠 담아, 어떤 점 가까이에 있는 것만 빨리 찾는다. */
export class StopGrid {
  private readonly x: Float32Array;
  private readonly y: Float32Array;
  private readonly west: number;
  private readonly south: number;
  private readonly columns: number;
  private readonly rows: number;
  /** c번 칸에 든 정류장은 members[start[c]]부터 members[start[c + 1] - 1]까지다. */
  private readonly start: Int32Array;
  private readonly members: Int32Array;

  constructor(x: Float32Array, y: Float32Array) {
    this.x = x;
    this.y = y;
    this.west = x.reduce((a, b) => Math.min(a, b), Infinity);
    this.south = y.reduce((a, b) => Math.min(a, b), Infinity);
    this.columns = this.columnOf(x.reduce((a, b) => Math.max(a, b), this.west)) + 1;
    this.rows = this.rowOf(y.reduce((a, b) => Math.max(a, b), this.south)) + 1;

    const cellOf = (stop: number) => this.rowOf(y[stop]) * this.columns + this.columnOf(x[stop]);
    this.start = new Int32Array(this.columns * this.rows + 1);
    for (let stop = 0; stop < x.length; stop++) this.start[cellOf(stop) + 1]++;
    for (let cell = 0; cell < this.columns * this.rows; cell++) this.start[cell + 1] += this.start[cell];
    this.members = new Int32Array(x.length);
    const next = this.start.slice();
    for (let stop = 0; stop < x.length; stop++) this.members[next[cellOf(stop)]++] = stop;
  }

  within({ x, y }: Point, meters: number): number[] {
    const found: number[] = [];
    const limit = meters * meters;
    const left = Math.max(this.columnOf(x - meters), 0);
    const right = Math.min(this.columnOf(x + meters), this.columns - 1);
    const top = Math.min(this.rowOf(y + meters), this.rows - 1);
    for (let row = Math.max(this.rowOf(y - meters), 0); row <= top; row++) {
      // 한 줄에서 이웃한 칸은 members에도 이어서 들어 있다.
      const from = this.start[row * this.columns + left];
      const to = this.start[row * this.columns + Math.max(right, left - 1) + 1];
      for (let i = from; i < to; i++) {
        const stop = this.members[i];
        const dx = this.x[stop] - x;
        const dy = this.y[stop] - y;
        if (dx * dx + dy * dy <= limit) found.push(stop);
      }
    }
    return found;
  }

  private columnOf(x: number): number {
    return Math.floor((x - this.west) / CELL_METERS);
  }

  private rowOf(y: number): number {
    return Math.floor((y - this.south) / CELL_METERS);
  }
}
