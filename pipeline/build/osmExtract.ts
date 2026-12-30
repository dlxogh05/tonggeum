import { closeSync, openSync, readSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { toPlane, type Point } from "../../src/network/geo.ts";

/**
 * OSM 추출본(.osm.pbf)을 읽는다. 형식: https://wiki.openstreetmap.org/wiki/PBF_Format
 * 점이 먼저, 길이 나중에 나오고 저마다 번호 순서라서 한 번만 훑는다.
 */

export type Tags = Record<string, string>;

export interface OsmNode {
  place: Point;
  tags: Tags;
}

export interface OsmWay {
  tags: Tags;
  /** 지나는 점. 범위를 벗어난 점은 뺐다. 번호가 같으면 같은 점이다. */
  nodes: number[];
}

export interface Extract {
  nodes: Map<number, OsmNode>;
  ways: OsmWay[];
  placeOf(node: number): Point;
}

interface Options {
  /** 남·서·북·동 */
  bounds: readonly [number, number, number, number];
  wantsNode(tags: Tags): boolean;
  wantsWay(tags: Tags): boolean;
}

/** 좌표의 단위(도) */
const NANO = 1e-9;

export function readExtract(path: string, { bounds, wantsNode, wantsWay }: Options): Extract {
  const [south, west, north, east] = bounds;
  const places = new PlaceTable();
  const nodes = new Map<number, OsmNode>();
  const ways: OsmWay[] = [];

  for (const block of blocksOf(path)) {
    const strings: string[] = [];
    const groups: Cursor[] = [];
    let granularity = 100;
    for (const field of block) {
      if (field === 1) strings.push(...textsOf(block.message()));
      else if (field === 2) groups.push(block.message());
      else if (field === 17) granularity = block.varint();
      else block.skip();
    }
    const unit = granularity * NANO;
    for (const group of groups) {
      for (const field of group) {
        if (field === 2) readDense(group.message(), unit, strings);
        else if (field === 3) readWay(group.message(), strings);
        else group.skip();
      }
    }
  }
  return { nodes, ways, placeOf: (node) => places.at(node) };

  function readDense(dense: Cursor, unit: number, strings: string[]) {
    let ids!: Cursor;
    let lats!: Cursor;
    let lons!: Cursor;
    let tags: Cursor | null = null;
    for (const field of dense) {
      if (field === 1) ids = dense.message();
      else if (field === 8) lats = dense.message();
      else if (field === 9) lons = dense.message();
      else if (field === 10) tags = dense.message();
      else dense.skip();
    }
    let [id, lat, lon] = [0, 0, 0];
    while (ids.isLeft) {
      id += ids.signed();
      lat += lats.signed();
      lon += lons.signed();
      const at = { lat: lat * unit, lon: lon * unit };
      const isInside = at.lat >= south && at.lat <= north && at.lon >= west && at.lon <= east;
      let found: Tags | null = null;
      for (let key = tags?.isLeft ? tags.varint() : 0; key !== 0; key = tags!.varint()) {
        const value = tags!.varint();
        if (isInside) (found ??= {})[strings[key]] = strings[value];
      }
      if (!isInside) continue;
      const place = toPlane(at);
      const node = places.add(id, place);
      if (found && wantsNode(found)) nodes.set(node, { place, tags: found });
    }
  }

  function readWay(way: Cursor, strings: string[]) {
    let keys: Cursor | null = null;
    let values: Cursor | null = null;
    let refs: Cursor | null = null;
    for (const field of way) {
      if (field === 2) keys = way.message();
      else if (field === 3) values = way.message();
      else if (field === 8) refs = way.message();
      else way.skip();
    }
    if (!keys || !values || !refs) return;
    const tags: Tags = {};
    while (keys.isLeft) tags[strings[keys.varint()]] = strings[values.varint()];
    if (!wantsWay(tags)) return;
    const found: number[] = [];
    let id = 0;
    while (refs.isLeft) {
      id += refs.signed();
      const node = places.find(id);
      if (node >= 0) found.push(node);
    }
    if (found.length > 1) ways.push({ tags, nodes: found });
  }
}

/** 점마다의 자리. 번호가 커지는 순서로 들어와서 이분 탐색으로 찾는다. */
class PlaceTable {
  private ids = new Float64Array(1 << 22);
  private xs = new Float32Array(1 << 22);
  private ys = new Float32Array(1 << 22);
  private size = 0;

  add(id: number, { x, y }: Point): number {
    if (this.size === this.ids.length) {
      this.ids = grow(this.ids, new Float64Array(this.size * 2));
      this.xs = grow(this.xs, new Float32Array(this.size * 2));
      this.ys = grow(this.ys, new Float32Array(this.size * 2));
    }
    this.ids[this.size] = id;
    this.xs[this.size] = x;
    this.ys[this.size] = y;
    return this.size++;
  }

  find(id: number): number {
    let [low, high] = [0, this.size - 1];
    while (low <= high) {
      const middle = (low + high) >>> 1;
      if (this.ids[middle] === id) return middle;
      if (this.ids[middle] < id) low = middle + 1;
      else high = middle - 1;
    }
    return -1;
  }

  at(node: number): Point {
    return { x: this.xs[node], y: this.ys[node] };
  }
}

function grow<T extends Float64Array | Float32Array>(from: T, to: T): T {
  to.set(from);
  return to;
}

/** 파일을 덩어리마다 풀어 준다. */
function* blocksOf(path: string): Generator<Cursor> {
  const file = openSync(path, "r");
  const read = (size: number) => {
    const bytes = Buffer.allocUnsafe(size);
    return readSync(file, bytes, 0, size, null) === size ? bytes : null;
  };
  try {
    for (let head = read(4); head; head = read(4)) {
      const header = new Cursor(read(head.readUInt32BE())!);
      let type = "";
      let size = 0;
      for (const field of header) {
        if (field === 1) type = header.text();
        else if (field === 3) size = header.varint();
        else header.skip();
      }
      const blob = new Cursor(read(size)!);
      if (type !== "OSMData") continue;
      for (const field of blob) {
        if (field === 1) yield new Cursor(blob.bytes());
        else if (field === 3) yield new Cursor(inflateSync(blob.bytes()));
        else blob.skip();
      }
    }
  } finally {
    closeSync(file);
  }
}

/** 덩어리마다 앞에 모아 둔 낱말. 칸이 하나뿐이다. */
function textsOf(table: Cursor): string[] {
  const texts: string[] = [];
  for (const _ of table) texts.push(table.text());
  return texts;
}

/** 프로토콜 버퍼를 앞에서부터 읽는다. 돌리면 칸 번호가 나온다. */
class Cursor {
  private wire = 0;
  private readonly buffer: Buffer;
  private at: number;
  private readonly end: number;

  constructor(buffer: Buffer, at = 0, end = buffer.length) {
    this.buffer = buffer;
    this.at = at;
    this.end = end;
  }

  get isLeft(): boolean {
    return this.at < this.end;
  }

  *[Symbol.iterator](): Generator<number> {
    while (this.isLeft) {
      const key = this.varint();
      this.wire = key & 7;
      yield key >>> 3;
    }
  }

  varint(): number {
    const { buffer } = this;
    let byte = buffer[this.at++];
    let value = byte & 127;
    // 점의 번호는 32비트를 넘어서 비트로 밀지 않고 곱한다.
    for (let scale = 128; byte > 127; scale *= 128) {
      byte = buffer[this.at++];
      value += (byte & 127) * scale;
    }
    return value;
  }

  signed(): number {
    const value = this.varint();
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
  }

  message(): Cursor {
    const size = this.varint();
    this.at += size;
    return new Cursor(this.buffer, this.at - size, this.at);
  }

  bytes(): Buffer {
    const size = this.varint();
    this.at += size;
    return this.buffer.subarray(this.at - size, this.at);
  }

  text(): string {
    return this.bytes().toString("utf8");
  }

  skip(): void {
    if (this.wire === 0) this.varint();
    else if (this.wire === 1) this.at += 8;
    else if (this.wire === 2) this.bytes();
    else this.at += 4;
  }
}
