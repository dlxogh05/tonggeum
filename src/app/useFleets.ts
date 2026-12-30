import { useMemo } from "react";
import { onwardFrom } from "../engine/along.ts";
import type { Live } from "../live/approaching.ts";
import type { Fleet } from "../map/fleets.ts";
import type { Stops } from "../network/network.ts";
import { hours } from "../plan/clock.ts";
import type { Option } from "../ui/PlaceCard.tsx";
import { toFleet } from "./scene.ts";
import { useLive } from "./useLive.ts";
import { useTrace } from "./useTrace.ts";

/** 이만큼 안에 탈 버스면 지금 다니는 차들을 보인다. */
const BUS_REACH = hours(3);

interface Watch {
  stops: Stops | null;
  now: number | null;
  /** 시간표를 펼친 구간에 오고 있는 차 */
  boardLive: Live | null;
}

/** 고른 길에서 타는 버스마다 지금 다니는 차들. 열차는 하루에 물을 수 있는 횟수가 적어 처음 타는 것과 시간표를 펼친 것만 보인다. */
export function useFleets(option: Option | null, { stops, now, boardLive }: Watch): Fleet[] {
  const { journey, live = null } = option ?? {};
  const first = journey?.legs.findIndex((leg) => leg.mode === "ride");
  const isFirstKnown = live !== null;
  const buses = useMemo(
    () =>
      (journey?.legs ?? []).flatMap((leg, i): Option[] => {
        const isAsked = leg.mode === "ride" && leg.line.route !== undefined && !(i === first && isFirstKnown);
        return isAsked ? [{ kind: "last", journey: onwardFrom(journey!, i) }] : [];
      }),
    [journey, first, isFirstKnown]
  );
  const lives = useLive(buses, { stops, now, watched: "now", within: BUS_REACH });
  const seen = useMemo(() => {
    const known = [live, ...lives, boardLive].filter((each) => each !== null);
    return [...new Map(known.map((each) => [`${each.ride.line.name} ${each.ride.stops[0]}`, each])).values()];
  }, [live, lives, boardLive]);
  const runs = seen.flatMap(({ vehicles }) => vehicles.map(({ at, ahead }) => [at, ...ahead]));
  const trace = useTrace(stops, runs);
  return useMemo(() => (trace ? seen.flatMap((each) => toFleet(trace, each) ?? []) : []), [trace, seen]);
}
