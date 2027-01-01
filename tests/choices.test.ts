import { describe, expect, it } from "vitest";
import { findCurfews, PLACE_WALK_METERS, TRANSFER_WORTH } from "../src/engine/curfew.ts";
import { EASE_WORTH, findEasyRoute, MAX_HEAD_START, SPARE, tollOf } from "../src/engine/easy.ts";
import { setOut, walkOut } from "../src/engine/explore.ts";
import { findChoices, findLastRoutes, findRoute, postpone, replay } from "../src/engine/journey.ts";
import { findDash, findFirstRoute } from "../src/engine/rescue.ts";
import { dashSeconds, usualNetwork, walkSeconds } from "../src/network/network.ts";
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
    // 다 따라가 보는 것은 느려서 100번만 한다. 그래도 컴퓨터가 바쁘면 5초 가까이 걸린다.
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
  }, 30_000);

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

describe("노선이 촘촘한 노선망 300개에서 지금 나설 때", () => {
  it("평소 걸리는 대로 셈하면 막차를 셈하는 식보다 늦게 닿지 않는다", () => {
    let sooner = 0;
    for (const { seed, network, home, place } of nights) {
      const careful = findRoute(network, place, home, 21 * 3600);
      if (!careful) continue;
      const usual = findRoute(usualNetwork(network), place, home, 21 * 3600);
      expect(usual!.arrive, seed).toBeLessThanOrEqual(careful.arrive);
      if (usual!.arrive < careful.arrive) sooner++;
    }
    expect(sooner).toBeGreaterThan(30);
  });

  it("가장 이른 길 뒤에, 처음 타는 버스가 저마다 다른 길을 늦지 않은 것만 놓는다", () => {
    let spares = 0;
    for (const { seed, network, home, place } of nights) {
      const choices = findChoices(network, place, home, 21 * 3600);
      expect(choices[0] ?? null, seed).toEqual(findRoute(network, place, home, 21 * 3600));
      const firsts = choices.map(({ steps }) => steps.find((step) => step.mode === "board")).map((step) => step && network.patterns.line[step.pattern]);
      expect(new Set(firsts).size, seed).toBe(firsts.length);
      for (const { arrive } of choices) {
        // 갈아타기를 줄이려고 몇 분 늦은 길을 앞에 놓기도 한다.
        expect(arrive, seed).toBeGreaterThan(choices[0].arrive - TRANSFER_WORTH);
        expect(arrive, seed).toBeLessThanOrEqual(choices[0].arrive + 30 * 60);
      }
      spares += Math.max(choices.length - 1, 0);
    }
    expect(spares).toBeGreaterThan(30);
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
