import { describe, expect, it } from "vitest";
import type { Extract } from "../pipeline/build/osmExtract.ts";
import { buildStreets } from "../pipeline/build/streets.ts";
import { distance, type Point } from "../src/network/geo.ts";
import type { Stops } from "../src/network/network.ts";
import { exitsOf } from "../src/streets/exits.ts";
import { StreetGraph } from "../src/streets/graph.ts";
import { directionOf, follow, goOn, toWalk, turnBetween } from "../src/streets/walk.ts";

type Tags = Record<string, string>;
/** 점의 번호가 곧 자리다. 12_34 → (1200, 3400)이 아니라 x*1만+y */
const at = (x: number, y: number) => x * 10_000 + y;
const placeOf = (node: number): Point => ({ x: Math.floor(node / 10_000), y: node % 10_000 });

function streetsOf(ways: [Tags, ...number[]][], nodes: [number, Tags][] = []) {
  const extract: Extract = {
    ways: ways.map(([tags, ...path]) => ({ tags, nodes: path })),
    nodes: new Map(nodes.map(([node, tags]) => [node, { place: placeOf(node), tags }])),
    placeOf
  };
  return buildStreets(extract, [{ x: 1000, y: 1000 }]).tiles;
}

function placed(tiles: ReturnType<typeof streetsOf>) {
  return [...tiles].map(([name, tile]) => {
    const [column, row] = name.split("_").map(Number);
    return { column, row, tile };
  });
}

function graphOf(...args: Parameters<typeof streetsOf>) {
  const graph = new StreetGraph();
  for (const { column, row, tile } of placed(streetsOf(...args))) graph.add(tile, column, row);
  return graph;
}

const walkOn = (graph: StreetGraph, from: Point, to: Point) => toWalk(graph.find(from, [{ id: 0, place: to }])!);
const alley = { highway: "residential" };

describe("골목길 찾기", () => {
  it("이어진 골목을 따라가고, 꺾는 곳과 들어서는 길의 이름을 안다", () => {
    const graph = graphOf([
      [alley, at(100, 100), at(100, 300), at(100, 500)],
      [{ ...alley, name: "퇴계로" }, at(100, 300), at(400, 300)]
    ]);
    const walk = walkOn(graph, { x: 100, y: 100 }, { x: 400, y: 300 });
    expect(walk.meters).toBeCloseTo(500);
    expect(walk.turns).toEqual([{ at: 200, side: "오른쪽", over: null, name: "퇴계로" }]);
  });

  it("칸이 나뉜 곳에서도 길이 이어진다", () => {
    const graph = graphOf([[alley, at(1900, 100), at(1990, 100), at(2100, 100)], [alley, at(2100, 100), at(2100, 400)]]);
    expect(walkOn(graph, { x: 1900, y: 100 }, { x: 2100, y: 400 }).meters).toBeCloseTo(500);
  });

  it("조금 돌더라도 큰길을 가로지르지 않고 횡단보도로 건넌다", () => {
    const side = { highway: "footway", footway: "sidewalk" };
    const graph = graphOf(
      [
        [side, at(100, 100), at(200, 100), at(300, 100)],
        [side, at(100, 130), at(200, 130), at(300, 130)],
        [{ highway: "footway", footway: "crossing", crossing: "traffic_signals" }, at(200, 100), at(200, 130)],
        [{ highway: "motorway" }, at(100, 100), at(100, 130)]
      ]
    );
    const walk = walkOn(graph, { x: 100, y: 100 }, { x: 100, y: 130 });
    expect(walk.meters).toBeCloseTo(230);
    expect(walk.turns.map(({ over, side }) => [over, side])).toEqual([["신호등 횡단보도", "왼쪽"], [null, "왼쪽"]]);
    expect(walk.turns[0].end! - walk.turns[0].at).toBeCloseTo(30);
  });

  it("들어갈 수 없는 길로는 가지 않고, 이어진 길이 없으면 null이다", () => {
    const graph = graphOf([[alley, at(100, 100), at(200, 100)], [{ ...alley, foot: "no" }, at(200, 100), at(800, 100)], [alley, at(800, 100), at(900, 100)]]);
    expect(graph.find({ x: 100, y: 100 }, [{ id: 0, place: { x: 900, y: 100 } }])).toBeNull();
    expect(graph.find({ x: 100, y: 3000 }, [{ id: 0, place: { x: 900, y: 100 } }])).toBeNull();
  });

  it("여러 출구 가운데 가장 덜 걷는 곳으로 간다", () => {
    const graph = graphOf([[alley, at(100, 100), at(500, 100)], [alley, at(500, 100), at(500, 400)]]);
    const found = graph.find({ x: 100, y: 100 }, [{ id: "1", place: { x: 500, y: 390 } }, { id: "2", place: { x: 480, y: 110 } }]);
    expect(found!.id).toBe("2");
  });

  it("나서는 출구가 여럿이면 덜 걷는 출구로 나간다", () => {
    const graph = graphOf([[alley, at(100, 100), at(500, 100)], [alley, at(500, 100), at(500, 400)]]);
    const exits = [{ x: 100, y: 100 }, { x: 450, y: 100 }];
    const goal = { x: 500, y: 300 };
    expect(graph.find(exits, [{ id: 0, place: goal }])!.path[0]).toEqual(exits[1]);
    expect(graph.measure(exits, [[goal], [{ x: 500, y: 400 }]], 1000).map((stroll) => stroll!.meters)).toEqual([250, 350]);
    // 갈림길까지 50m인데 40m만 가 보면 못 찾는다.
    expect(graph.measure(exits, [[goal]], 40)).toEqual([null]);
  });

  it("이미 그 자리면 남은 길이 0이다", () => {
    const here = { x: 100, y: 100 };
    const walk = walkOn(graphOf([[alley, at(100, 100), at(500, 100)]]), here, here);
    expect(follow(walk, here, 0)).toMatchObject({ left: 0, away: 0 });
  });

  it("먼 길이 아니면 덜 꺾는 쪽으로 간다", () => {
    const graph = graphOf([
      [alley, at(100, 100), at(200, 100)],
      [alley, at(200, 100), at(200, 200)],
      [alley, at(200, 200), at(300, 200)],
      [alley, at(300, 200), at(300, 300)],
      [alley, at(200, 100), at(305, 100)],
      [alley, at(305, 100), at(300, 200)]
    ]);
    expect(walkOn(graph, { x: 100, y: 100 }, { x: 300, y: 300 }).path).toContainEqual({ x: 305, y: 100 });
  });

  it("마구 그은 골목 40곳에서 모든 길을 따져 가장 나은 것과 같다", () => {
    let seed = 3;
    const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    /** 걷는 거리에, 직각으로 꺾을 때마다 20m */
    const costOf = (path: readonly Point[]) =>
      path.slice(1).reduce((sum, point, i) => {
        const turned = i === 0 ? 0 : Math.abs(turnBetween(directionOf(path[i - 1], path[i]), directionOf(path[i], point)));
        return sum + distance(path[i], point) + (turned / 90) * 20;
      }, 0);
    for (let round = 0; round < 40; round++) {
      const nodes = Array.from({ length: 8 }, () => at(100 + random(300), 100 + random(300)));
      const pairs = Array.from({ length: 11 }, () => [nodes[random(8)], nodes[random(8)]]).filter(([a, b]) => a !== b);
      const graph = graphOf(pairs.map(([a, b]): [Tags, ...number[]] => [alley, a, b]));
      const [from, to] = [pairs[0][0], pairs.at(-1)![1]];
      let best = from === to ? 0 : Infinity;
      const tryAll = (path: number[]) => {
        const last = path.at(-1)!;
        if (last === to) best = Math.min(best, costOf(path.map(placeOf)));
        for (const [a, b] of [...pairs, ...pairs.map(([a, b]) => [b, a])]) if (a === last && !path.includes(b)) tryAll([...path, b]);
      };
      if (from !== to) tryAll([from]);
      const found = graph.find(placeOf(from), [{ id: 0, place: placeOf(to) }]);
      if (best === Infinity) expect(found).toBeNull();
      else expect(costOf(found!.path)).toBeCloseTo(best, 0);
    }
  });
});

describe("길 따라가기", () => {
  const graph = graphOf([[alley, at(100, 100), at(100, 500)], [alley, at(100, 500), at(400, 500)], [alley, at(100, 500), at(100, 900)], [alley, at(400, 500), at(400, 100)]]);
  const goal = [{ id: 0, place: { x: 400, y: 500 } }];
  const step = (before: ReturnType<typeof goOn<number>>, x: number, y: number) => goOn(before, graph, { place: { x, y }, accuracy: 8 }, goal);

  it("온 만큼 줄고, 지나간 꺾는 곳은 사라진다", () => {
    const start = step(null, 100, 100);
    expect(start!.progress.left).toBeCloseTo(700);
    expect(start!.progress.ahead).toHaveLength(1);
    const later = step(step(start, 103, 460), 160, 500);
    expect(later!.progress.left).toBeCloseTo(240);
    expect(later!.progress.ahead).toHaveLength(0);
  });

  it("한두 번 튄 것은 참고, 이어서 벗어나면 그 자리에서 다시 찾는다", () => {
    let going = step(step(null, 100, 100), 100, 480);
    const first = going!.walk;
    going = step(step(going, 100, 560), 100, 600);
    expect(going!.walk).toBe(first);
    going = step(going, 100, 640);
    expect(going!.walk).not.toBe(first);
    expect(going!.progress.left).toBeCloseTo(440);
  });

  it("되돌아오는 길에서 가까운 반대쪽에 붙지 않는다", () => {
    const path = [{ x: 0, y: 0 }, { x: 0, y: 300 }, { x: 15, y: 300 }, { x: 15, y: 0 }];
    expect(follow({ id: 0, path, meters: 615, turns: [] }, { x: 9, y: 50 }, 40).at).toBeCloseTo(50);
  });

  it("왼쪽으로 도는 각이 양수다", () => {
    expect(turnBetween(0, 270)).toBe(90);
    expect(turnBetween(350, 10)).toBe(-20);
  });
});

describe("역의 출구", () => {
  it("가까운 다른 역의 출구는 넣지 않는다", () => {
    const entrance = (ref: string) => ({ railway: "subway_entrance", ref });
    const tiles = placed(streetsOf([[alley, at(900, 900), at(1600, 900)]], [[at(950, 900), entrance("1")], [at(1050, 900), entrance("2")], [at(1550, 900), entrance("7")]]));
    const stops = { x: [1000, 1600], y: [900, 900], names: ["충무로역", "명동역"], stationLines: [[3], [4]] } as unknown as Stops;
    expect(exitsOf(tiles, stops, 0).map(({ id }) => id)).toEqual(["1", "2"]);
  });
});
