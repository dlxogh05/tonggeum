import { useEffect, useMemo, useState } from "react";
import { StreetLayer } from "../map/streetLayer.ts";
import { distance, type Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";
import { exitsOf } from "../streets/exits.ts";
import { cellOf } from "../streets/format.ts";
import type { Destination, StreetGraph } from "../streets/graph.ts";
import { graphOf, startsOf } from "../streets/strolls.ts";
import { loadStreets, type PlacedTile } from "../streets/tiles.ts";
import { follow, goOn, toWalk, type Going } from "../streets/walk.ts";
import type { Fix } from "./pace.ts";

/** 나서는 곳에서도 갈 곳에서도 이보다 멀면(m) 아직 차에 있거나 다른 데서 켠 것이다. */
const ELSEWHERE = 1500;

export const isAround = (place: Point, ends: readonly Point[]) => ends.some((end) => distance(place, end) <= ELSEWHERE);

export interface Guidance {
  layer: StreetLayer;
  going: Going<string | null>;
  /** 역에서 나설 때 나갈 출구의 번호 */
  leaveBy: string | null;
}

/**
 * goal까지 골목으로 걷는 길. goal이 역의 번호면 가장 빨리 닿는 출구로 간다.
 * 지금 있는 곳(here)을 모르면 start에서부터의 길을 보여 준다. start가 역의 번호면 갈 곳에 가까운 출구로 나선다.
 * 자료를 받지 못했거나 이어진 길이 없으면 null
 */
export function useWalk(here: Fix | undefined, start: number | Point, goal: number | Point | null, stops: Stops): Guidance | null {
  const [tiles, setTiles] = useState<readonly PlacedTile[] | null>(null);
  const [followed, setFollowed] = useState<Going<string | null> | null>(null);
  const target = useMemo(() => (goal === null ? null : pointOf(stops, goal)), [goal, stops]);
  const from = here?.place ?? pointOf(stops, start);

  const cell = target && `${cellOf(from.x)},${cellOf(from.y)}`;
  useEffect(() => {
    if (!cell) return;
    let isCurrent = true;
    loadStreets([from, target!]).then(
      (loaded) => isCurrent && setTiles(loaded),
      // 전파가 약해 못 받으면 직선거리로 안내한다.
      () => {}
    );
    return () => {
      isCurrent = false;
    };
  }, [cell, target]);

  const streets = useMemo(() => (tiles && tiles.length > 0 ? { graph: graphOf(tiles), layer: new StreetLayer(tiles) } : null), [tiles]);
  const destinations = useMemo<Destination<string | null>[]>(() => {
    if (!target || !tiles) return [];
    const exits = typeof goal === "number" && goal < stops.stationLines.length ? exitsOf(tiles, stops, goal) : [];
    return exits.length > 0 ? exits : [{ id: null, place: target }];
  }, [goal, target, tiles, stops]);

  const isHere = here !== undefined;
  const planned = useMemo(
    () => (streets && !isHere ? plan(streets.graph, startsOf(tiles!, stops, start), destinations) : null),
    [streets, isHere, start, destinations]
  );
  useEffect(() => {
    if (streets && here) setFollowed((before) => goOn(before, streets.graph, here, destinations));
  }, [streets, here, destinations]);

  const going = isHere ? followed : planned;
  if (!streets || !going) return null;
  const [door] = going.walk.path;
  const leaveBy = isHere || typeof start !== "number" || start >= stops.stationLines.length ? null : exitAt(tiles!, stops, start, door);
  return { layer: streets.layer, going, leaveBy };
}

/** 아직 나서지 않은 길 */
function plan<Id>(graph: StreetGraph, starts: readonly Point[], destinations: readonly Destination<Id>[]): Going<Id> | null {
  const found = graph.find(starts, destinations);
  if (!found) return null;
  const walk = toWalk(found);
  return { walk, progress: follow(walk, walk.path[0], 0), strays: 0 };
}

const exitAt = (tiles: readonly PlacedTile[], stops: Stops, station: number, door: Point) =>
  exitsOf(tiles, stops, station).find(({ place }) => distance(place, door) < 1)?.id ?? null;
