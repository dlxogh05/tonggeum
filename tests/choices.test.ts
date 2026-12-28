import { describe, expect, it } from "vitest";
import { findCurfews, PLACE_WALK_METERS } from "../src/engine/curfew.ts";
import { EASE_WORTH, findEasyRoute, MAX_HEAD_START, SPARE, tollOf } from "../src/engine/easy.ts";
import { explore, setOut, walkOut } from "../src/engine/explore.ts";
import { findLastRoutes, findRoute, postpone, replay } from "../src/engine/journey.ts";
import { findDash, findFirstRoute, findShortcut } from "../src/engine/rescue.ts";
import { dashSeconds, walkMeters, walkSeconds } from "../src/network/network.ts";
import { lightestByBruteForce } from "./exhaustive.ts";
import { createRandom, createRandomNetwork, randomPoint } from "./randomNetwork.ts";

const DEADLINE = 26 * 3600;
const PACE = 6 * 60;

/** 고를 길이 여럿 나오도록 노선을 촘촘히 깐다. */
const nights = Array.from({ length: 300 }, (_, i) => {
  const random = createRandom(i + 1);
  const network = createRandomNetwork(random, [10, 16]);
  const home = randomPoint(random);
  const place = randomPoint(random);
  return { seed: `씨앗 ${i + 1}`, network, home, place, curfews: findCurfews(network, home, DEADLINE) };
});

describe("노선이 촘촘한 노선망 300개에서 편한 길은", () => {
  const choices = nights.flatMap(({ seed, network, home, place, curfews }) => {
    const [latest] = findLastRoutes(network, curfews, place);
    return latest ? [{ seed, network, home, place, latest, easy: findEasyRoute(network, curfews, place, latest) }] : [];
  });

  it("모든 길을 다 따라가 본 것 가운데 가장 덜 힘들다", () => {
    let lighter = 0;
    // 다 따라가 보는 것은 느려서 100번만 한다.
    for (const { seed, network, home, place, latest, easy } of choices.slice(0, 100)) {
      const spared = postpone(network, latest, DEADLINE, SPARE);
      const unhurried = spared && spared.leave >= latest.leave - MAX_HEAD_START ? spared : latest;
      const lightest = lightestByBruteForce(network, home, DEADLINE, place, latest.leave);
      if (lightest < tollOf(unhurried, latest.leave) - EASE_WORTH) {
        expect(tollOf(easy, latest.leave), seed).toBeLessThanOrEqual(lightest + 0.001);
        lighter++;
      } else {
        expect(easy, seed).toEqual(unhurried);
      }
    }
    expect(lighter).toBeGreaterThan(10);
  });

  it("막차보다 60분 넘게 일찍 나서지 않고, 3분 늦게 나서도 마감 전에 집에 닿는다", () => {
    for (const { seed, network, latest, easy } of choices) {
      expect(easy.leave, seed).toBeGreaterThanOrEqual(latest.leave - MAX_HEAD_START);
      expect(easy.leave, seed).toBeLessThanOrEqual(latest.leave);
      if (easy.leave > latest.leave - SPARE) continue;
      const late = replay(network, easy.leave + SPARE, easy.steps);
      expect(late?.arrive, seed).toBeLessThanOrEqual(DEADLINE);
    }
  });
});

describe("노선이 촘촘한 노선망 300개에서 비상일 때", () => {
  it("뛰어서 잡는 막차는 1초라도 늦으면 놓친다", () => {
    let checked = 0;
    for (const { seed, network, home, place, curfews } of nights) {
      const dash = findDash(network, curfews, place, PACE);
      if (!dash) continue;
      const stops = network.grid.within(place, 1500);
      const run = (stop: number) =>
        Math.min(dashSeconds(network, place, stop, PACE), walkSeconds(network, place, stop));
      const late = findRoute(network, place, home, dash.leave + 1, {
        curfews,
        start: setOut(stops, dash.leave + 1, run)
      });
      expect(dash.arrive, seed).toBeLessThanOrEqual(DEADLINE);
      expect(late, seed).toBeNull();
      expect(dash.leave, seed).toBeGreaterThanOrEqual(findLastRoutes(network, curfews, place)[0]?.leave ?? 0);
      checked++;
    }
    expect(checked).toBeGreaterThan(100);
  });

  it("집에 못 가면 남은 차로 가장 가까이 간다", () => {
    const leave = 21.5 * 3600;
    let checked = 0;
    for (const { seed, network, home, place } of nights) {
      let least = walkMeters(network, place, home) - 2000;
      const worth = least;
      for (const alighted of explore(network, walkOut(network, place, leave), { maxRides: 5, until: () => Infinity })) {
        for (const [stop, { time }] of alighted) {
          least = Math.min(least, walkMeters(network, stop, home) + ((time - leave) * 1000) / 600);
        }
      }
      const shortcut = findShortcut(network, place, home, leave);
      if (least === worth) {
        expect(shortcut, seed).toBeNull();
        continue;
      }
      expect(shortcut!.meters + ((shortcut!.route.arrive - leave) * 1000) / 600, seed).toBeCloseTo(least, 3);
      expect(shortcut!.meters, seed).toBe(walkMeters(network, shortcut!.stop, home));
      checked++;
    }
    expect(checked).toBeGreaterThan(15);
  });

  it("첫차 길은 가장 일찍 닿으면서 되도록 늦게 나선다", () => {
    const from = 20 * 3600;
    let postponed = 0;
    for (const { seed, network, home, place } of nights) {
      const soonest = findRoute(network, place, home, from);
      const first = findFirstRoute(network, place, home, from);
      expect(first?.arrive, seed).toBe(soonest?.arrive);
      if (!first) continue;
      expect(first.leave, seed).toBeGreaterThanOrEqual(from);
      expect(replay(network, first.leave + 1, first.steps)?.arrive ?? Infinity, seed).toBeGreaterThan(first.arrive);
      if (first.leave > from) postponed++;
    }
    expect(postponed).toBeGreaterThan(50);
  });

  it("있던 곳에서 걸어갈 만한 정류장만 본다", () => {
    for (const { network, place } of nights) {
      expect([...walkOut(network, place, 0).keys()]).toEqual(network.grid.within(place, PLACE_WALK_METERS));
    }
  });
});
