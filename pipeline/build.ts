/** data/raw의 원본으로 src/data의 파일을 만든다. */
import { existsSync } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { dayTypes, type StopsFile, type TimetableFile } from "../src/network/format.ts";
import { buildBasemap } from "./build/basemap.ts";
import { readDistricts } from "./build/districts.ts";
import { encodeDay, numberStops } from "./build/encode.ts";
import { assertNotShrunk } from "./build/guard.ts";
import { buildGyeonggiBus } from "./build/gyeonggiBus.ts";
import { buildIncheonBus } from "./build/incheonBus.ts";
import { buildPlaces } from "./build/places.ts";
import type { Schedule } from "./build/schedule.ts";
import { buildSeoulBus } from "./build/seoulBus.ts";
import { buildSubway } from "./build/subway.ts";
import { readJson } from "./collect/http.ts";
import { dataDir, rawDir } from "./paths.ts";

const raw = (name: string) => join(rawDir, name);
const published = (name: string) => join(dataDir, `${name}.json`);

const districts = await readDistricts(raw("openStreetMap"));
const subway = await buildSubway(raw("subway"));
const sources = [
  subway,
  await buildSeoulBus(raw("seoulBus")),
  await buildGyeonggiBus(raw("gyeonggiBus")),
  await buildIncheonBus(raw("incheonBus"))
];
const schedule: Schedule = {
  stops: sources.flatMap((source) => source.stops),
  frequencies: sources.flatMap((source) => source.frequencies),
  trains: sources.flatMap((source) => source.trains)
};
const { file, indexOf } = numberStops(schedule, districts);
console.log(`정류장 ${indexOf.size.toLocaleString()}곳, 그중 지하철역 ${file.stationLines.length}곳`);

const stops: StopsFile = { collectedOn: await dateOf(join(raw("seoulBus"), "routes.json")), ...file };
const timetables = dayTypes.map((day) => [day, encodeDay(schedule, day, indexOf)] as const);
for (const [day, timetable] of timetables) {
  if (existsSync(published(day))) assertNotShrunk(await readJson<TimetableFile>(published(day)), timetable);
}

// 정류장 번호가 어긋난 파일이 섞이지 않게, 다 만들고 확인한 뒤에 한꺼번에 쓴다.
const files = {
  basemap: await buildBasemap(raw("openStreetMap"), subway),
  places: await buildPlaces(raw("openStreetMap"), raw("subwayRiders"), districts, subway.stops),
  stops,
  ...Object.fromEntries(timetables)
};
for (const [name, content] of Object.entries(files)) {
  const text = JSON.stringify(content);
  await writeFile(published(name), text);
  console.log(`${name}.json: ${kilobytes(Buffer.byteLength(text))}, 압축하면 ${kilobytes(gzipSync(text).length)}`);
}

/** 파일을 받은 날 "2026-12-28" */
async function dateOf(path: string): Promise<string> {
  const { mtime } = await stat(path);
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(mtime);
}

function kilobytes(bytes: number): string {
  return `${Math.round(bytes / 1024).toLocaleString()}KB`;
}
