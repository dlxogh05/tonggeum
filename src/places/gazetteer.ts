import type { PlacesFile } from "../network/format.ts";
import { distance, toPlane, type Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";
import { initialsOf, isInitials } from "./hangul.ts";

/** 이름으로 찾을 수 있는 곳 */
export interface NamedPlace {
  name: string;
  place: Point;
  /** 어느 시·군·구에 있는지. 같은 이름을 구별하게 한다. */
  district: string;
  /** 지하철역이면 지나는 노선 */
  lines: string[];
}

interface Entry extends NamedPlace {
  /** 띄어쓰기를 뺀 이름. 초성은 처음 찾을 때 뽑아 둔다. */
  key: string;
  initials?: string;
}

/** 이름이 같고 이보다 가까우면 한 곳으로 친다. 환승역이나 길 건너 정류장이 그렇다. */
const SAME_PLACE_METERS = 800;
/** 역에서 이만큼 떨어진 곳까지는 역 이름으로 부른다. */
const STATION_REACH_METERS = 350;
const STOP_REACH_METERS = 700;

/** 역, 동네, 정류장 이름을 찾고, 지도에서 누른 곳에 이름을 붙인다. */
export class Gazetteer {
  /** 역과 동네. 사람들이 주로 찾는 이름이다. */
  private readonly landmarks: Entry[];
  private readonly busStops: Entry[];
  private readonly stops: Stops;

  constructor(stops: Stops, { suburbs, districts, neighborhoods }: PlacesFile) {
    this.stops = stops;
    const all = stops.names.map((name, stop) => {
      const line = stops.stationLines[stop];
      return toEntry(name, pointOf(stops, stop), stops.districtOf(stop), line ? [line] : []);
    });
    this.landmarks = [
      ...joinTransfers(all.slice(0, stops.stationLines.length)),
      ...[...suburbs, ...neighborhoods, ...districts].map((at) => toEntry(at.name, toPlane(at), at.district))
    ];
    this.busStops = all.slice(stops.stationLines.length);
  }

  search(text: string, limit: number): NamedPlace[] {
    const query = keyOf(text);
    if (!query) return [];
    // 역과 동네가 같은 정도로 맞는 버스 정류장보다 앞에 온다.
    const matches: Entry[][] = [[], [], [], [], [], []];
    const collect = (entries: Entry[], group: number) => {
      for (const entry of entries) {
        const closeness = match(entry, query);
        if (closeness !== null) matches[group + closeness].push(entry);
      }
    };
    collect(this.landmarks, 0);
    collect(this.busStops, 3);

    const found: NamedPlace[] = [];
    for (const place of matches.flat()) {
      if (found.some((other) => isSamePlace(place, other))) continue;
      found.push(place);
      if (found.length === limit) break;
    }
    return found;
  }

  /** "홍대입구역", "망원1동주민센터"처럼 누른 곳을 부를 이름 */
  nameOf(place: Point): string {
    const { stationLines, names, grid } = this.stops;
    const stations = grid.within(place, STATION_REACH_METERS).filter((stop) => stop < stationLines.length);
    const near = stations.length > 0 ? stations : grid.within(place, STOP_REACH_METERS);
    if (near.length === 0) return "이름 없는 곳";
    const away = (stop: number) => distance(place, pointOf(this.stops, stop));
    return shortNameOf(names[near.reduce((a, b) => (away(a) <= away(b) ? a : b))]);
  }
}

/** 대부분의 이름은 고칠 것이 없다. 5만여 개를 다 고쳐 쓰면 느려서 먼저 살펴본다. */
const keyOf = (text: string) => (/[\sA-Z]/.test(text) ? text.replace(/\s+/g, "").toLowerCase() : text);

const isSamePlace = (a: NamedPlace, b: NamedPlace) =>
  a.name === b.name && distance(a.place, b.place) < SAME_PLACE_METERS;

function toEntry(name: string, place: Point, district: string, lines: string[] = []): Entry {
  return { name, place, district, lines, key: keyOf(name) };
}

/** 딱 맞으면 0, 앞에서부터 맞으면 1, 중간에 들어 있으면 2 */
function match(entry: Entry, query: string): number | null {
  const text = isInitials(query) ? (entry.initials ??= initialsOf(entry.key)) : entry.key;
  const at = text.indexOf(query);
  if (at < 0) return null;
  if (at > 0) return 2;
  const isStation = entry.lines.length > 0;
  return text.length === query.length || (isStation && text.length === query.length + 1) ? 0 : 1;
}

function joinTransfers(stations: Entry[]): Entry[] {
  const byName = new Map<string, Entry[]>();
  for (const station of stations) {
    const namesakes = byName.get(station.name) ?? [];
    const known = namesakes.find((other) => isSamePlace(station, other));
    if (known) known.lines.push(...station.lines);
    else byName.set(station.name, [...namesakes, station]);
  }
  return [...byName.values()].flat();
}

/** 버스 정류장은 "이름.다른 이름.또 다른 이름"으로, 더러는 "지하철2호선강남역"처럼 붙여서 적혀 있다. */
export function shortNameOf(name: string): string {
  const first = name.split(/[.·,(]/)[0].trim() || name;
  return first.replace(/^지하철(\d호선)/, "지하철 $1 ").replace(/(거리)([^ ]+방면)$/, "$1 $2");
}
