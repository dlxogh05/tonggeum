/** data/raw의 원본으로 src/data의 파일을 만든다. 받아야 하는 원본이 없으면 data/schedules의 지난번 시각표를 쓴다. */
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { dayTypes, type StopsFile, type TimetableFile } from "../src/network/format.ts";
import { readStops } from "../src/network/network.ts";
import { packShapes, shapeCell } from "../src/shapes/format.ts";
import { linkKey } from "../src/shapes/trace.ts";
import { buildBasemap } from "./build/basemap.ts";
import type { BoardFile } from "./build/boards.ts";
import { measureDetours } from "./build/detours.ts";
import { readDistricts } from "./build/districts.ts";
import { encodeDay, numberStops } from "./build/encode.ts";
import { assertNotShrunk } from "./build/guard.ts";
import { buildGyeonggiBus } from "./build/gyeonggiBus.ts";
import { buildIncheonBus } from "./build/incheonBus.ts";
import { readLastTimes } from "./build/incomingBus.ts";
import { buildPlaces } from "./build/places.ts";
import { traceRailways } from "./build/railways.ts";
import { refresh } from "./build/refresh.ts";
import type { Schedule } from "./build/schedule.ts";
import { buildSeoulBus } from "./build/seoulBus.ts";
import { buildShapes } from "./build/shapes.ts";
import { readStationDepths } from "./build/stationDepths.ts";
import { BOARD_LINES, buildSeoulSubway, buildSubway } from "./build/subway.ts";
import type { TracksFile } from "./build/tracks.ts";
import { readTransfers } from "./build/transfers.ts";
import { readJson } from "./collect/http.ts";
import { dataDir, rawDir, schedulesDir, shapesDir, streetsDir, tracksFile } from "./paths.ts";

const raw = (name: string) => join(rawDir, name);
const published = (name: string) => join(dataDir, `${name}.json`);
type Build<T> = (dir: string, collectedAt: Date, kept: T | null) => Promise<T>;
const collected = <T>(name: string, listFile: string, build: Build<T>) =>
  refresh<T>(join(raw(name), listFile), join(schedulesDir, `${name}.json`), (...args) => build(raw(name), ...args));
const collectedSchedule = (name: string, listFile: string, build: Build<Schedule>) =>
  collected<Schedule>(name, listFile, async (...args) => {
    const schedule = await build(...args);
    // 노선마다 되풀이되는 정류장은 하나씩만 남긴다.
    return { ...schedule, stops: [...new Map(schedule.stops.map((stop) => [stop.id, stop])).values()] };
  });
const merge = (sources: Schedule[]): Schedule => ({
  stops: sources.flatMap((source) => source.stops),
  frequencies: sources.flatMap((source) => source.frequencies),
  trains: sources.flatMap((source) => source.trains)
});

const districts = await readDistricts(raw("openStreetMap"));
const seoulSubway = await collectedSchedule("seoulSubway", "stations.json", (dir) => buildSeoulSubway(dir, raw("subway")));
const subway = merge([seoulSubway, await buildSubway(raw("subway"))]);
const incoming = await collected("incomingBus", "routes.json", readLastTimes);
const buses = {
  "서울 버스": await collectedSchedule("seoulBus", "routes.json", buildSeoulBus),
  "경기 버스": await collectedSchedule("gyeonggiBus", "route.txt", (dir) => buildGyeonggiBus(dir, incoming.lastTimes)),
  "인천 버스": await collectedSchedule("incheonBus", "routes.json", (dir) => buildIncheonBus(dir, incoming.lastTimes))
};
const schedule = merge([subway, ...Object.values(buses)]);
const transfers = await readTransfers(raw("subway"), new Set(subway.stops.map(({ id }) => id)));
const { file, indexOf } = numberStops(schedule, districts, await readStationDepths(raw("subway")), transfers);
console.log(`정류장 ${indexOf.size.toLocaleString()}곳, 그중 지하철역 ${file.stationLines.length}곳`);

const boards = await Promise.all(
  BOARD_LINES.map(async ({ name }) => [name, await readJson<BoardFile>(join(raw("subway"), `${name}.json`))] as const)
);
const sources = { "지하철 1~9호선": seoulSubway, ...Object.fromEntries(boards), ...buses, "서울에 오는 버스 막차": incoming };
const collectedOn = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, source.collectedOn]));
const stops: StopsFile = { collectedOn, ...file };
stops.detours = await measureDetours(stops, streetsDir);
const timetables = dayTypes.map((day) => [day, encodeDay(schedule, day, indexOf)] as const);
for (const [day, timetable] of timetables) {
  if (existsSync(published(day))) assertNotShrunk(await readJson<TimetableFile>(published(day)), timetable);
}

const shapes = buildShapes(stops, timetables.map(([, timetable]) => timetable), streetsDir, await readJson<TracksFile>(tracksFile));
const shapeOf = new Map(shapes.map(({ from, to, path }) => [linkKey(from, to), path]));
const railways = traceRailways(subway, (from, to) => shapeOf.get(linkKey(indexOf.get(from)!, indexOf.get(to)!))!);

// 정류장 번호가 어긋난 파일이 섞이지 않게, 다 만들고 확인한 뒤에 한꺼번에 쓴다.
const files = {
  basemap: await buildBasemap(raw("openStreetMap"), railways),
  places: await buildPlaces(raw("openStreetMap"), raw("subwayRiders"), districts, subway.stops),
  stops,
  ...Object.fromEntries(timetables)
};
for (const [name, content] of Object.entries(files)) {
  const text = JSON.stringify(content);
  await writeFile(published(name), text);
  console.log(`${name}.json: ${kilobytes(Buffer.byteLength(text))}, 압축하면 ${kilobytes(gzipSync(text).length)}`);
}

await rm(shapesDir, { recursive: true, force: true });
await mkdir(shapesDir, { recursive: true });
const { x, y } = readStops(stops);
const cells = Map.groupBy(shapes, ({ from }) => shapeCell({ x: x[from], y: y[from] }));
let packed = 0;
for (const [cell, members] of cells) {
  const text = JSON.stringify(packShapes(members));
  await writeFile(join(shapesDir, `${cell}.json`), text);
  packed += gzipSync(text).length;
}
console.log(`shapes: 정류장 사이 ${shapes.length.toLocaleString()}곳, ${cells.size}칸, 압축하면 ${kilobytes(packed)}`);

function kilobytes(bytes: number): string {
  return `${Math.round(bytes / 1024).toLocaleString()}KB`;
}
