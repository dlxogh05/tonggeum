import { useMemo } from "react";
import type { Journey } from "../engine/journey.ts";
import type { DayType } from "../network/format.ts";
import type { Point } from "../network/geo.ts";
import type { Choice, Option, WayName } from "../ui/PlaceCard.tsx";
import { useAnswer } from "../ui/useAnswer.ts";
import type { Fallback, Question, Ways } from "../worker/messages.ts";

interface Situation {
  question: Question;
  tomorrow: DayType;
  /** 나서는 곳. 아직 고르지 않았으면 null */
  place: Point | null;
  choice: Choice;
  pace: number;
  /** 지금 시각. 오늘이 아닌 날을 보고 있으면 null */
  now: number | null;
  /** 나서 보는 시각 */
  leave: number;
}

/** 카드에 보일 길 */
export interface Shown {
  /** 집마다 돌아가는 길. 아직 찾는 중이면 null */
  everyone: Ways[] | null;
  /** 펼친 집에 가는 방법마다 고를 수 있는 길. 아직 찾는 중이면 null */
  options: Record<WayName, Option[] | null>;
  way: WayName;
  option: Option | null;
}

/** place에서 집에 가는 여러 방법을 작업자에게 물어 모은다. */
export function useWays({ question, tomorrow, place, choice, pace, now, leave }: Situation): Shown {
  const journeys = useAnswer(
    "findWays",
    useMemo(() => place && { question, place, pace }, [question, place, pace])
  );
  const everyone = journeys.to?.question === question && journeys.to.place === place ? journeys.output : null;
  const ways = everyone?.[choice.home] ?? null;
  const latest = ways?.last[0];

  const home = question.homes[choice.home];
  const trip = useMemo(() => place && { day: question.day, place, home }, [question.day, place, home]);
  const departure = useAnswer(
    "findDeparture",
    useMemo(() => trip && { trip, leave }, [trip, leave])
  );

  const isMissed = ways !== null && (!latest || (now !== null && now > latest.leave));
  const way = choice.way ?? (isMissed ? "rescue" : "last");
  const lastChance = ways && (ways.dash ?? latest);
  const missedAt = lastChance ? Math.max(leave, lastChance.leave + 60) : leave;
  const needsFallback = ways !== null && way === "rescue";
  const fallback = useAnswer(
    "findFallback",
    useMemo(
      () => (trip && needsFallback ? { trip, tomorrow, missedAt } : null),
      [trip, needsFallback, tomorrow, missedAt]
    )
  );

  const options: Shown["options"] = {
    now: departure.to?.trip === trip ? list("now", departure.output) : null,
    easy: ways && list("easy", ways.easy),
    last: ways && list("last", ...ways.last),
    rescue: ways && listRescues(ways, fallback.to?.trip === trip ? fallback.output : null, now)
  };
  const found = options[way];
  return { everyone, options, way, option: found?.[choice.option] ?? found?.[0] ?? null };
}

const list = (kind: Option["kind"], ...journeys: (Journey | null)[]): Option[] =>
  journeys.flatMap((journey) => (journey ? [{ kind, journey }] : []));

/** 뛰어도 이만큼을 못 벌면 권하지 않는다. */
const DASH_WORTH = 60;

function listRescues({ dash, last: [latest] }: Ways, fallback: Fallback | null, now: number | null): Option[] | null {
  const isWorthwhile = dash && (!latest || dash.leave >= latest.leave + DASH_WORTH) && (now === null || now <= dash.leave);
  const dashes = isWorthwhile ? list("dash", dash) : [];
  if (!fallback) return dashes.length > 0 ? dashes : null;
  const { shortcut, next } = fallback;
  return [
    ...dashes,
    ...list("shortcut", shortcut).map((option) => ({ ...option, metersLeft: shortcut!.meters })),
    ...list("next", next)
  ];
}
