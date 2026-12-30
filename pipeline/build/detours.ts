import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { packDetours, type Detours, type StopsFile } from "../../src/network/format.ts";
import { distance } from "../../src/network/geo.ts";
import { DETOUR, pointOf, readStops, strollSeconds, TRANSFER_METERS } from "../../src/network/network.ts";
import { CELL, cellOf, tileName } from "../../src/streets/format.ts";
import { doorsOf, graphOf } from "../../src/streets/strolls.ts";
import type { PlacedTile } from "../../src/streets/tiles.ts";

/*
 * 갈아타려고 걷는 길은 직선거리로 어림하는데, 철길이나 큰길을 돌아가야 하는 짝이 있다.
 * 골목을 따라 잰 시간이 어림보다 많이 긴 짝만 적어 둔다. 노선망을 펼칠 때 그 시간을 쓴다.
 */

type Pair = [number, number, number];

/** 어림보다 이만큼(초) 넘게 걸리는 짝만 적는다. 그 아래는 차를 타기 전에 두는 여유로 덮인다. */
const WORTH = 120;
/** 이보다 돌아가야 하면(m) 갈아탈 수 없는 짝으로 친다. */
const FARTHEST = 1800;
/** 한 번에 읽는 칸의 수(가로세로) */
const BLOCK = 4;
const THREADS = 4;

export async function measureDetours(file: StopsFile, streetsDir: string): Promise<Detours> {
  const parts = await Promise.all(
    Array.from(
      { length: THREADS },
      (_, part) =>
        new Promise<Pair[]>((resolve, reject) => {
          const worker = new Worker(new URL(import.meta.url), { workerData: { file, streetsDir, part } });
          worker.once("message", resolve);
          worker.once("error", reject);
        })
    )
  );
  const pairs = parts.flat().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cut = pairs.filter(([, , seconds]) => seconds === Infinity).length;
  console.log(`갈아타는 걷기: 어림보다 ${WORTH / 60}분 넘게 도는 짝 ${pairs.length}, 그중 이어지지 않는 짝 ${cut}`);
  return packDetours(pairs);
}

function measurePart({ file, streetsDir, part }: { file: StopsFile; streetsDir: string; part: number }): Pair[] {
  const stops = readStops(file);
  const stations = stops.stationLines.length;
  const blocks = Map.groupBy(Array(stops.count).keys(), (stop) =>
    [stops.x[stop], stops.y[stop]].map((at) => Math.floor(at / (CELL * BLOCK))).join()
  );
  const pairs: Pair[] = [];
  [...blocks].forEach(([key, members], i) => {
    if (i % THREADS !== part) return;
    const [column, row] = key.split(",").map((at) => Number(at) * BLOCK);
    const tiles: PlacedTile[] = [];
    for (let c = column - 1; c <= column + BLOCK; c++) {
      for (let r = row - 1; r <= row + BLOCK; r++) {
        const path = join(streetsDir, `${tileName(c, r)}.json`);
        if (existsSync(path)) tiles.push({ column: c, row: r, tile: JSON.parse(readFileSync(path, "utf8")) });
      }
    }
    const graph = graphOf(tiles);
    const covered = new Set(tiles.map(({ column, row }) => tileName(column, row)));
    for (const stop of members) {
      const from = pointOf(stops, stop);
      // 버스 정류장에서 잰다. 역과 역 사이는 공개된 환승 시간을 쓴다.
      if (stop < stations || !covered.has(tileName(cellOf(from.x), cellOf(from.y)))) continue;
      const near = stops.grid.within(from, TRANSFER_METERS).filter((other) => other < stations || other > stop);
      const found = graph.measure([from], near.map((other) => doorsOf(tiles, stops, other)), FARTHEST);
      // 하나도 닿지 않으면 정류장 자리가 길에서 먼 것이다.
      if (found.every((stroll) => stroll === null)) continue;
      found.forEach((stroll, n) => {
        const guess = strollSeconds({ meters: distance(from, pointOf(stops, near[n])) * DETOUR, signals: 0 });
        const seconds = stroll ? strollSeconds(stroll) : Infinity;
        if (seconds > guess + WORTH) pairs.push([stop, near[n], seconds]);
      });
    }
  });
  return pairs;
}

if (!isMainThread) parentPort!.postMessage(measurePart(workerData));
