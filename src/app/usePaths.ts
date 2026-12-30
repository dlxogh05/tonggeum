import { useMemo } from "react";
import { pathsOf } from "../engine/along.ts";
import type { Journey } from "../engine/journey.ts";
import type { Point } from "../network/geo.ts";
import type { Stops } from "../network/network.ts";
import type { ServiceDay } from "../plan/clock.ts";
import type { Trace } from "../shapes/trace.ts";
import { useAnswer } from "../ui/useAnswer.ts";
import type { Ends } from "../worker/messages.ts";

/** 구간마다 지도에 그을 선. 타는 구간은 도로나 철길을, 걷는 구간은 골목을 따라가고, 아직 못 찾았으면 곧게 잇는다. */
export function usePaths(
  stops: Stops | null,
  trace: Trace | null,
  day: ServiceDay,
  from: Point | null,
  home: Point | undefined,
  journey: Journey | undefined
): Point[][] | null {
  const walks = stops && from && home && journey ? walksOf(stops, from, home, journey) : [];
  // 차가 오는 시각만 바뀐 길이면 다시 묻지 않는다.
  const key = JSON.stringify(walks);
  const traced = useAnswer(
    "traceStrolls",
    useMemo(() => (walks.length > 0 ? { day, ends: walks.map(({ ends }) => ends) } : null), [day, key])
  );
  const lines = traced.isFresh ? traced.output : null;
  return useMemo(() => {
    if (!trace || !from || !home || !journey) return null;
    const paths = pathsOf(trace, from, home, journey.legs);
    walks.forEach(({ leg }, i) => (paths[leg] = lines?.[i] ?? paths[leg]));
    return paths;
  }, [trace, from, home, journey, key, lines]);
}

/** 바깥을 걷는 구간들. 역 안에서 갈아타는 길은 골목 자료에 없다. */
function walksOf({ stationLines }: Stops, from: Point, home: Point, { legs }: Journey): { leg: number; ends: Ends }[] {
  return legs.flatMap((leg, i) => {
    if (leg.mode !== "walk") return [];
    const [before, after] = [legs[i - 1], legs[i + 1]];
    const start = before?.mode === "ride" ? before.stops.at(-1)! : from;
    const end = after?.mode === "ride" ? after.stops[0] : home;
    const isInside = [start, end].every((spot) => typeof spot === "number" && spot < stationLines.length);
    return isInside ? [] : [{ leg: i, ends: [start, end] }];
  });
}
