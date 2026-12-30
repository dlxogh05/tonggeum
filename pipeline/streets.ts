/** data/raw/streets의 OSM 추출본으로 public/streets의 골목 자료와, 차가 지나는 선을 이을 data/tracks.json을 만든다. 정류장이 있는 칸만 만들므로 build:data를 먼저 돌린다. */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { StopsFile } from "../src/network/format.ts";
import { readStops } from "../src/network/network.ts";
import { readExtract } from "./build/osmExtract.ts";
import { buildStreets, wantsNode, wantsWay } from "./build/streets.ts";
import { readJson } from "./collect/http.ts";
import { CAPITAL_AREA } from "./collect/openStreetMap.ts";
import { dataDir, rawDir, streetsDir, tracksFile } from "./paths.ts";

const { x, y } = readStops(await readJson<StopsFile>(join(dataDir, "stops.json")));
const extract = readExtract(join(rawDir, "streets", "south-korea.osm.pbf"), { bounds: CAPITAL_AREA, wantsNode, wantsWay });
const { tiles, tracks } = buildStreets(
  extract,
  Array.from(x, (_, stop) => ({ x: x[stop], y: y[stop] }))
);

await rm(streetsDir, { recursive: true, force: true });
await mkdir(streetsDir, { recursive: true });
let [total, packed, largest] = [0, 0, 0];
for (const [name, tile] of tiles) {
  const text = JSON.stringify(tile);
  await writeFile(join(streetsDir, `${name}.json`), text);
  const size = gzipSync(text).length;
  total += Buffer.byteLength(text);
  packed += size;
  largest = Math.max(largest, size);
}
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;
console.log(`골목 ${tiles.size.toLocaleString()}칸: ${megabytes(total)}, 압축하면 ${megabytes(packed)}, 가장 큰 칸 ${Math.round(largest / 1024)}KB`);

const trackText = JSON.stringify(tracks);
await writeFile(tracksFile, trackText);
console.log(`철길 ${tracks.railways.length.toLocaleString()}토막, 칸 밖의 고속도로 ${tracks.highways.length.toLocaleString()}토막: ${megabytes(Buffer.byteLength(trackText))}`);
