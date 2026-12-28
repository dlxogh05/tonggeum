import { describe, expect, it } from "vitest";
import { curfewsAt, findCurfews, NEVER, type Curfews } from "../src/engine/curfew.ts";
import { findRoute, toJourney, type Ride } from "../src/engine/journey.ts";
import { latestByBruteForce } from "./exhaustive.ts";
import { createRandom, createRandomNetwork, randomPoint } from "./randomNetwork.ts";

const DEADLINE = 26 * 3600;
const seeds = Array.from({ length: 300 }, (_, i) => i + 1);

const latestOf = ({ byRides }: Curfews) =>
  Array.from(byRides[0].leaveBy, (_, stop) => Math.max(...byRides.map(({ leaveBy }) => leaveBy[stop])));

describe("아무렇게나 만든 노선망 300개에서", () => {
  it("모든 길을 다 따라가 본 답과 막차 시각이 같다", () => {
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const home = randomPoint(random);
      const found = latestOf(findCurfews(network, home, DEADLINE));
      expect(found, `씨앗 ${seed}`).toEqual(latestByBruteForce(network, home, DEADLINE));
    }
  });

  it("막차 시각에 나서면 마감 전에 집에 닿고, 1초라도 늦으면 못 닿는다", () => {
    let checked = 0;
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const home = randomPoint(random);
      const place = randomPoint(random);
      const curfews = findCurfews(network, home, DEADLINE);
      curfewsAt(network, curfews, place).forEach((_, rides, byRides) => {
        const leave = Math.max(...byRides.slice(0, rides + 1));
        if (leave === NEVER) return;
        const limits = { maxRides: rides, curfews };
        const last = findRoute(network, place, home, leave, limits);
        expect(last?.arrive, `씨앗 ${seed}, ${rides}번 타기`).toBeLessThanOrEqual(DEADLINE);
        expect(findRoute(network, place, home, leave + 1, limits), `씨앗 ${seed}, ${rides}번 타기`).toBeNull();
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(200);
  });

  it("경로의 시각이 앞뒤가 맞는다", () => {
    for (const seed of seeds) {
      const random = createRandom(seed);
      const network = createRandomNetwork(random);
      const home = randomPoint(random);
      const place = randomPoint(random);
      const route = findRoute(network, place, home, 22 * 3600);
      if (!route) continue;
      const journey = toJourney(network, route);
      let clock = journey.leave;
      for (const leg of journey.legs) {
        if (leg.mode === "walk") {
          clock += leg.seconds;
          continue;
        }
        expect(leg.depart, `씨앗 ${seed}`).toBeGreaterThanOrEqual(clock);
        expect(leg.arrive).toBeGreaterThanOrEqual(leg.depart + ((leg as Ride).wait ?? 0));
        clock = leg.arrive;
      }
      expect(clock).toBe(journey.arrive);
    }
  });
});
