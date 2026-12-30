/**
 * 원본 데이터를 data/raw에 받는다.
 *   npm run collect              전부
 *   npm run collect gyeonggiBus  하나만
 *
 * 경기 버스와 OpenStreetMap은 그냥 받을 수 있고, 나머지는 .env.local에 인증키가 있어야 한다.
 * 도시철도 운행정보는 내려받기 주소가 고정돼 있지 않아 손으로 넣는다(docs/data.md).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { collectGyeonggiBus } from "./collect/gyeonggiBus.ts";
import { collectIncheonBus } from "./collect/incheonBus.ts";
import { collectOpenStreetMap } from "./collect/openStreetMap.ts";
import { collectIncomingBus, collectSeoulBus } from "./collect/seoulBus.ts";
import { collectSeoulSubway } from "./collect/seoulSubway.ts";
import { collectShinbundang } from "./collect/shinbundang.ts";
import { collectSubwayRiders } from "./collect/subwayRiders.ts";
import { rawDir } from "./paths.ts";

const collectors = {
  seoulBus: collectSeoulBus,
  gyeonggiBus: collectGyeonggiBus,
  incheonBus: collectIncheonBus,
  incomingBus: collectIncomingBus,
  seoulSubway: collectSeoulSubway,
  subway: collectShinbundang,
  subwayRiders: collectSubwayRiders,
  openStreetMap: collectOpenStreetMap
};

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const asked = process.argv.slice(2);
const names = Object.keys(collectors) as (keyof typeof collectors)[];
const unknown = asked.filter((name) => !names.includes(name as keyof typeof collectors));
if (unknown.length > 0) throw new Error(`모르는 이름: ${unknown.join(", ")} (가능: ${names.join(", ")})`);

for (const name of names) {
  if (asked.length === 0 || asked.includes(name)) await collectors[name](join(rawDir, name));
}
