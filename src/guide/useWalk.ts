import { useEffect, useMemo, useState } from "react";
import { StreetLayer } from "../map/streetLayer.ts";
import { distance, type Point } from "../network/geo.ts";
import { exitsOf } from "../streets/exits.ts";
import { cellOf } from "../streets/format.ts";
import { StreetGraph, type Destination } from "../streets/graph.ts";
import { loadStreets, type PlacedTile } from "../streets/tiles.ts";
import { goOn, type Going } from "../streets/walk.ts";
import type { Stops } from "../network/network.ts";
import type { Fix } from "./pace.ts";

/** 이보다 멀면(m) 아직 차에 있거나 위치가 옛것이라 길을 찾지 않는다. */
const FARTHEST = 4000;

export interface Guidance {
  layer: StreetLayer;
  going: Going<string | null>;
}

/**
 * 지금 있는 곳에서 goal까지 골목으로 걷는 길. goal이 역의 번호면 가장 빨리 닿는 출구로 간다.
 * 위치를 모르거나 자료를 받지 못했거나 이어진 길이 없으면 null
 */
export function useWalk(last: Fix | undefined, goal: number | Point | null, stops: Stops): Guidance | null {
  const [tiles, setTiles] = useState<readonly PlacedTile[] | null>(null);
  const [going, setGoing] = useState<Going<string | null> | null>(null);
  const target = useMemo(() => (typeof goal === "number" ? { x: stops.x[goal], y: stops.y[goal] } : goal), [goal, stops]);
  const isNear = last !== undefined && target !== null && distance(last.place, target) < FARTHEST;

  const cell = isNear && `${cellOf(last.place.x)},${cellOf(last.place.y)}`;
  useEffect(() => {
    if (!cell) return;
    let isCurrent = true;
    loadStreets([last!.place, target!]).then(
      (loaded) => isCurrent && setTiles(loaded),
      // 전파가 약해 못 받으면 직선거리로 안내한다.
      () => {}
    );
    return () => {
      isCurrent = false;
    };
  }, [cell, target]);

  const streets = useMemo(() => {
    if (!tiles || tiles.length === 0) return null;
    const graph = new StreetGraph();
    for (const { column, row, tile } of tiles) graph.add(tile, column, row);
    return { graph, layer: new StreetLayer(tiles) };
  }, [tiles]);
  const destinations = useMemo<Destination<string | null>[]>(() => {
    if (!target || !tiles) return [];
    const exits = typeof goal === "number" && goal < stops.stationLines.length ? exitsOf(tiles, stops, goal) : [];
    return exits.length > 0 ? exits : [{ id: null, place: target }];
  }, [goal, target, tiles, stops]);

  useEffect(() => {
    if (streets && isNear) setGoing((before) => goOn(before, streets.graph, last, destinations));
  }, [streets, last, isNear, destinations]);

  return streets && going && isNear ? { layer: streets.layer, going } : null;
}
