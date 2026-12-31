import { NEVER } from "../engine/curfew.ts";
import type { Journey } from "../engine/journey.ts";
import type { Meeting } from "../engine/meeting.ts";
import type { Approaching, Live } from "../live/approaching.ts";
import type { Label } from "../map/labels.ts";
import type { Fleet } from "../map/fleets.ts";
import type { RouteLeg } from "../map/markers.ts";
import { toPlane, type Point } from "../network/geo.ts";
import type { PlacesFile } from "../network/format.ts";
import { tonightAt } from "../plan/clock.ts";
import type { Home } from "../plan/plan.ts";
import type { Trace } from "../shapes/trace.ts";
import { lengthOf, nearestOn, slice } from "../streets/graph.ts";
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

/** 지도에 쓸 이름. 앞에 있을수록 먼저 자리를 차지한다. hasTimes면 번화가마다 나서야 하는 시각도 적는다. */
export function toLabels({ districts, suburbs, neighborhoods }: PlacesFile, areas: readonly Area[], hasTimes: boolean): Label[] {
  const areaNames = new Set(areas.map((area) => area.name));
  return [
    ...areas.map(
      ({ name, place, until, overnight }): Label => ({
        name,
        place,
        until: overnight,
        leaveBy: hasTimes && overnight !== NEVER ? until : undefined,
        kind: "area"
      })
    ),
    ...[...suburbs, ...districts]
      .filter(({ name }) => !areaNames.has(name))
      .map((at): Label => ({ name: at.name, place: toPlane(at), kind: "district" })),
    ...neighborhoods.map((at): Label => ({ name: at.name, place: toPlane(at), kind: "neighborhood" }))
  ];
}

/** 타러 가는 노선의 차들을 지도에 놓는다. 탈 차를 모르면 가장 가까이 온 차를 앞세운다. */
export function toFleet(trace: Trace, { ride: { line, stops: [here] }, at, vehicles, mine }: Live): Fleet | null {
  const shown = mine ?? vehicles[0];
  if (!shown) return null;
  return {
    label: lineLabel(line),
    ...lineColors(line),
    isTrain: line.kind === "지하철",
    hasMine: mine !== null,
    seenAt: performance.now() - (tonightAt(new Date()).time - at) * 1000,
    vehicles: [shown, ...vehicles.filter((vehicle) => vehicle !== shown)].map((vehicle) => ({
      id: vehicle.id,
      place: vehicle.place,
      ahead: wayTo(trace, here, vehicle),
      seconds: vehicle.arrival === null ? null : vehicle.arrival - at
    }))
  };
}

/** 차가 있는 곳부터 타는 곳까지 지날 선. 막 지난 정류장과 다음 정류장 사이에서 차와 가장 가까운 자리부터다. */
function wayTo(trace: Trace, here: number, { place, at, ahead }: Approaching): Point[] {
  const run = [at, ...ahead.slice(0, -1), here];
  const whole = trace(run);
  return slice(whole, nearestOn(whole, place, 0, lengthOf(trace(run.slice(0, 2)))).at, Infinity);
}

/** 귀갓길을 지도에 그을 선으로 바꾼다. paths는 구간마다 지나는 곳이다. */
export function toLegs({ legs }: Journey, paths: readonly Point[][]): RouteLeg[] {
  return legs.map(({ mode }, i) => ({ mode, path: paths[i] }));
}
