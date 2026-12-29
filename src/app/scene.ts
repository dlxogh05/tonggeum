import { NEVER } from "../engine/curfew.ts";
import type { Journey } from "../engine/journey.ts";
import type { Meeting } from "../engine/meeting.ts";
import type { Live } from "../live/approaching.ts";
import type { Label } from "../map/labels.ts";
import type { Fleet, RouteLeg } from "../map/markers.ts";
import { toPlane, type Point } from "../network/geo.ts";
import type { PlacesFile } from "../network/format.ts";
import { pointOf, type Stops } from "../network/network.ts";
import type { Home } from "../plan/plan.ts";
import type { Area } from "../ui/AreaList.tsx";
import { lineColors, lineLabel } from "../ui/lines.ts";

/** 번화가마다 나서야 하는 시각을 붙인다. */
export function toAreas({ areas }: PlacesFile, meetings: readonly Meeting[], homes: readonly Home[]): Area[] {
  const byArea = new Map(meetings.map((meeting) => [meeting.area, meeting]));
  return areas.map((area, i) => {
    const meeting = byArea.get(i);
    const first = meeting && homes.length > 1 ? homes[meeting.leaveBy.indexOf(meeting.until)].name : null;
    const { until, overnight } = meeting ?? { until: NEVER, overnight: NEVER };
    return { name: area.name, place: toPlane(area), until, overnight, firstToLeave: first };
  });
}

/** 지도에 쓸 이름. 앞에 있을수록 먼저 자리를 차지한다. */
export function toLabels({ districts, suburbs, neighborhoods }: PlacesFile, areas: readonly Area[]): Label[] {
  const areaNames = new Set(areas.map((area) => area.name));
  return [
    ...areas.map(({ name, place, overnight }): Label => ({ name, place, until: overnight, kind: "area" })),
    ...[...suburbs, ...districts]
      .filter(({ name }) => !areaNames.has(name))
      .map((at): Label => ({ name: at.name, place: toPlane(at), kind: "district" })),
    ...neighborhoods.map((at): Label => ({ name: at.name, place: toPlane(at), kind: "neighborhood" }))
  ];
}

/** 타러 가는 노선의 차들을 지도에 놓는다. 탈 차를 모르면 가장 가까이 온 차를 앞세운다. */
export function toFleet(stops: Stops, { ride: { line, stops: [here] }, vehicles, mine }: Live): Fleet | null {
  const shown = mine ?? vehicles[0];
  if (!shown) return null;
  return {
    label: lineLabel(line),
    ...lineColors(line),
    path: [...shown.ahead.slice(0, -1), here].map((stop) => pointOf(stops, stop)),
    vehicles: [shown, ...vehicles.filter((vehicle) => vehicle !== shown)]
  };
}

/** 귀갓길을 지도에 그을 선으로 바꾼다. */
export function toLegs(stops: Stops, from: Point, home: Point, { legs }: Journey): RouteLeg[] {
  const rides = legs.map((leg) => (leg.mode === "ride" ? leg.stops.map((stop) => pointOf(stops, stop)) : null));
  return legs.map((leg, i) => ({
    mode: leg.mode,
    path: rides[i] ?? [rides[i - 1]?.at(-1) ?? from, rides[i + 1]?.[0] ?? home]
  }));
}
