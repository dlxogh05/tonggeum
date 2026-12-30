import { distance, type Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";
import { unpack, type Destination } from "./graph.ts";
import type { PlacedTile } from "./tiles.ts";

/** 역의 가운데에서 출구까지(m). 긴 역은 끝에서 끝까지 400m가 넘는다. */
const EXIT_REACH = 450;

/** 그 역의 출구들. id는 출구 번호다. 가까운 다른 역의 출구는 뺀다. */
export function exitsOf(tiles: readonly PlacedTile[], stops: Stops, station: number): Destination<string>[] {
  const center = pointOf(stops, station);
  const rivals = Array.from({ length: stops.stationLines.length }, (_, stop) => stop).filter(
    (stop) => stops.names[stop] !== stops.names[station] && distance(center, pointOf(stops, stop)) < EXIT_REACH * 2
  );
  const isOurs = (place: Point) => {
    const away = distance(place, center);
    return away < EXIT_REACH && rivals.every((stop) => distance(place, pointOf(stops, stop)) > away);
  };
  return tiles
    .flatMap(({ column, row, tile }) => tile.exits.map(([x, y, id]) => ({ id, place: unpack([x, y], column, row)[0] })))
    .filter(({ place }) => isOurs(place));
}
