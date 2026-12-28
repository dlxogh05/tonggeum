import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findCurfews } from "../src/engine/curfew.ts";
import { findLastJourneys } from "../src/engine/journey.ts";
import { rankMeetings } from "../src/engine/meeting.ts";
import { dayTypes, type PlacesFile, type StopsFile, type TimetableFile } from "../src/network/format.ts";
import { toPlane } from "../src/network/geo.ts";
import { buildNetwork } from "../src/network/network.ts";
import { hours } from "../src/plan/clock.ts";

const read = <T>(name: string) => JSON.parse(readFileSync(`src/data/${name}.json`, "utf8")) as T;
const stopsFile = read<StopsFile>("stops");
const areas = read<PlacesFile>("places").areas.map(toPlane);

const HOMES = {
  서현역: { lat: 37.385, lon: 127.1233 },
  부평역: { lat: 37.4895, lon: 126.7245 },
  의정부역: { lat: 37.7386, lon: 127.0459 }
};
const DEADLINE = hours(29);
/** 길까지 찾는 것은 느려서 번화가 열몇 곳에 한 번만 한다. */
const SAMPLE_EVERY = 12;

/** 새로 받은 시각표가 이상하면 배포하기 전에 여기서 걸린다. */
describe.each(dayTypes)("배포하는 자료, %s", (day) => {
  const network = buildNetwork(stopsFile, read<TimetableFile>(day));

  it.each(Object.entries(HOMES))("%s에 사는 사람이 번화가에서 돌아온다", (_, home) => {
    const curfews = findCurfews(network, toPlane(home), DEADLINE);
    const evenings = rankMeetings(network, [curfews], areas);
    expect(evenings.length).toBeGreaterThan(areas.length * 0.95);
    expect(evenings.at(-1)!.until).toBeGreaterThan(hours(20));

    for (const { area, until } of evenings.filter((_, i) => i % SAMPLE_EVERY === 0)) {
      const [latest] = findLastJourneys(network, curfews, areas[area]);
      expect(latest.leave).toBe(until);
      expect(latest.arrive).toBeLessThanOrEqual(DEADLINE);
    }
  });
});
