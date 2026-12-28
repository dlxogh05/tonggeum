import { NEVER } from "../engine/curfew.ts";
import type { Journey } from "../engine/journey.ts";
import type { Meeting } from "../engine/meeting.ts";
import type { Label } from "../map/labels.ts";
import type { RouteLeg } from "../map/markers.ts";
import { toPlane, type Point } from "../network/geo.ts";
import type { PlacesFile } from "../network/format.ts";
import { pointOf, type Stops } from "../network/network.ts";
import type { Home } from "../plan/plan.ts";
import type { Area } from "../ui/AreaList.tsx";

/** 번화가마다 나서야 하는 시각을 붙인다. */
export function toAreas({ areas }: PlacesFile, meetings: readonly Meeting[], homes: readonly Home[]): Area[] {
  const byArea = new Map(meetings.map((meeting) => [meeting.area, meeting]));
  return areas.map((area, i) => {
    const meeting = byArea.get(i);
    const first = meeting && homes.length > 1 ? homes[meeting.leaveBy.indexOf(meeting.until)].name : null;
    return { name: area.name, place: toPlane(area), until: meeting?.until ?? NEVER, firstToLeave: first };
  });
}

/** 지도에 쓸 이름. 앞에 있을수록 먼저 자리를 차지한다. */
export function toLabels({ districts, suburbs, neighborhoods }: PlacesFile, areas: readonly Area[]): Label[] {
  const areaNames = new Set(areas.map((area) => area.name));
  return [
    ...areas.map(({ name, place, until }): Label => ({ name, place, until, kind: "area" })),
    ...[...suburbs, ...districts]
      .filter(({ name }) => !areaNames.has(name))
      .map((at): Label => ({ name: at.name, place: toPlane(at), kind: "district" })),
    ...neighborhoods.map((at): Label => ({ name: at.name, place: toPlane(at), kind: "neighborhood" }))
  ];
}

/** 귀갓길을 지도에 그을 선으로 바꾼다. */
export function toLegs(stops: Stops, from: Point, home: Point, { legs }: Journey): RouteLeg[] {
  const rides = legs.map((leg) => (leg.mode === "ride" ? leg.stops.map((stop) => pointOf(stops, stop)) : null));
  return legs.map((leg, i) => ({
    mode: leg.mode,
    path: rides[i] ?? [rides[i - 1]?.at(-1) ?? from, rides[i + 1]?.[0] ?? home]
  }));
}
