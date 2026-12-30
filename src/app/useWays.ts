import { useMemo } from "react";
import { isWorthwhile, TRANSFER_WORTH } from "../engine/curfew.ts";
import type { Journey } from "../engine/journey.ts";
import { boarded, canCatch, lastCallOf, type Live } from "../live/approaching.ts";
import type { Point } from "../network/geo.ts";
import type { Stops } from "../network/network.ts";
import type { ServiceDay } from "../plan/clock.ts";
import type { Choice, Option, WayName } from "../ui/PlaceCard.tsx";
import { useAnswer } from "../ui/useAnswer.ts";
import type { Fallback, Question, Trip, Ways } from "../worker/messages.ts";
import { useLive } from "./useLive.ts";

interface Situation {
  stops: Stops | null;
  question: Question;
  tomorrow: ServiceDay;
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
export function useWays({ stops, question, tomorrow, place, choice, pace, now, leave }: Situation): Shown {
  const streets = useAnswer(
    "waitForStreets",
    useMemo(() => place && { day: question.day, place, homes: question.homes }, [question, place])
  );
  const isAgain = streets.isFresh && streets.output === true;
  const journeys = useAnswer(
    "findWays",
    useMemo(() => place && { question, place, pace, isAgain }, [question, place, pace, isAgain])
  );
  const everyone = journeys.to?.question === question && journeys.to.place === place ? journeys.output : null;
  const ways = everyone?.[choice.home] ?? null;

  const home = question.homes[choice.home];
  const { day, maxWalk } = question;
  const trip = useMemo(() => place && { day, maxWalk, place, home }, [day, maxWalk, place, home]);
  const departure = useAnswer(
    "findChoices",
    useMemo(() => trip && { trip, leave }, [trip, leave])
  );
  const isDepartureKnown = departure.to?.trip === trip;
  const departing = isDepartureKnown ? departure.output : null;

  const scheduled = useMemo(
    () => [
      toOption("easy", ways?.easy),
      toOption("dash", ways?.dash),
      ...(ways?.last ?? []).map((journey) => toOption("last", journey)),
      ...(departing ?? []).map((journey, i): Option => ({ kind: "now", journey, isSpare: i > 0 }))
    ],
    [departing, ways]
  );
  const watched = choice.way === "rescue" ? "dash" : (choice.way ?? "last");
  const [easy, dash, ...others] = useSighted(trip, scheduled, { stops, now, watched });
  const departures = compact(others).filter(({ kind }) => kind === "now");
  // 첫 차가 늦거나 먼저 가 버려서 못 쓰게 된 길은 뒤로 미룬다.
  const last = compact(others).filter(({ kind }) => kind === "last").sort((a, b) => Number(a.isBroken) - Number(b.isBroken));
  const latest = last[0] ?? null;

  const isMissed = ways !== null && (!latest || latest.live?.isGone || (now !== null && now > latest.journey.leave));
  const way = choice.way ?? (isMissed ? "rescue" : "last");
  // 막차가 먼저 가 버렸어도 시각표에는 남아 있으니, 그 막차 뒤부터 찾는다.
  const lastChance = ways?.dash ?? ways?.last[0];
  const missedAt = lastChance ? Math.max(leave, lastChance.leave + 60) : leave;
  const needsFallback = ways !== null && way === "rescue";
  const fallback = useAnswer(
    "findFallback",
    useMemo(
      () => (trip && needsFallback ? { trip, tomorrow, missedAt } : null),
      [trip, needsFallback, tomorrow, missedAt]
    )
  );
  const overnight = ways?.overnight ?? null;
  const waits = useMemo(
    () => (fallback.output && fallback.to?.trip === trip ? listWaits(fallback.output, overnight, missedAt) : null),
    [fallback.output, fallback.to, trip, overnight, missedAt]
  );
  const waitLives = useLive(waits ?? NOTHING, { stops, now, watched: "next" });

  const dashes = dash && isWorthRunning(dash, latest, now) ? [dash] : [];
  const options: Shown["options"] = {
    now: isDepartureKnown ? listDepartures(departures, latest, leave) : null,
    easy: ways && compact([easy]),
    last: ways && last,
    rescue: waits
      ? [...dashes, ...waits.map((option, i) => ({ ...option, live: waitLives[i], isBroken: waitLives[i]?.isGone }))]
      : dashes.length > 0
        ? dashes
        : null
  };
  return { everyone, options, way, option: options[way]?.[choice.option] ?? options[way]?.[0] ?? null };
}

const NOTHING: never[] = [];

const toOption = (kind: Option["kind"], journey: Journey | null | undefined): Option | null =>
  journey ? { kind, journey } : null;

const compact = (options: readonly (Option | null)[]) => options.filter((option) => option !== null);

/** 시각표로 찾은 길마다, 처음 탈 차가 실제로 오는 시각에 맞춰 고친다. */
function useSighted(
  trip: Trip | null,
  options: readonly (Option | null)[],
  watch: { stops: Stops | null; now: number | null; watched: Option["kind"] }
): (Option | null)[] {
  const lives = useLive(options, watch);
  const sighted = useAnswer(
    "findSighted",
    useMemo(() => {
      const sightings = options.flatMap((option, i) => {
        const mine = lives[i]?.mine;
        return option && mine ? [[i, { journey: option.journey, seen: boarded(mine), isUsual: option.kind === "now" }] as const] : [];
      });
      return trip && sightings.length > 0 ? { trip, sightings: new Map(sightings) } : null;
    }, [trip, options, lives])
  );
  const found = sighted.to?.trip === trip ? sighted.output : null;
  const { now } = watch;
  return useMemo(
    () => options.map((option, i) => option && adjust(option, lives[i], lives[i]?.mine ? found?.get(i) : undefined, now)),
    [options, lives, found, now]
  );
}

/** actual은 처음 탈 차가 실제로 오는 시각으로 다시 셈한 길. 갈아탈 차를 놓치면 null, 아직 모르면 undefined */
function adjust(
  option: Option,
  live: Live | null,
  actual: Journey | null | undefined,
  now: number | null
): Option {
  const { kind, journey } = option;
  const isBroken = actual === null || live?.isGone === true;
  const lastCall = live && !isBroken && now !== null ? lastCallOf(live, journey.leave, now) : journey.leave;
  // 지금 나서는 길은 나서는 시각이 정해져 있고, 편한 길은 마감이 지난 뒤까지 붙들고 있을 까닭이 없다.
  const leave = kind === "now" ? journey.leave : kind === "easy" ? Math.min(lastCall, journey.leave) : lastCall;
  return { ...option, journey: { ...(actual ?? journey), leave }, live, isBroken };
}

/** leave에 나서는 길. 시각표로는 끊겼어도 막차가 늦게 와서 탈 수 있으면 그 차를 탄다. */
function listDepartures([first, ...spares]: Option[], latest: Option | null, leave: number): Option[] {
  // 다른 버스는 어디쯤 오는지 보일 때만 믿고, 작은 차이로는 길을 바꾸지 않는다.
  const [spare] = spares
    .filter(({ live, isBroken }) => live?.mine && !isBroken)
    .sort((a, b) => a.journey.arrive - b.journey.arrive);
  const isSpareBetter = spare && (first.isBroken || spare.journey.arrive <= first.journey.arrive - TRANSFER_WORTH);
  const next = isSpareBetter ? spare : (first ?? null);
  const mine = latest?.live?.mine;
  const isCatchable = latest && mine && !latest.isBroken && canCatch(mine, leave + latest.live!.walk);
  const late: Option | null = isCatchable ? { ...latest, kind: "now", journey: { ...latest.journey, leave } } : null;
  const isLateBetter = late && (!next || next.isBroken || late.journey.arrive < next.journey.arrive);
  return compact([isLateBetter ? late : next]);
}

/** 뛰어도 이만큼을 못 벌면 권하지 않는다. */
const DASH_WORTH = 60;

function isWorthRunning(dash: Option, latest: Option | null, now: number | null): boolean {
  if (dash.isBroken || (now !== null && now > dash.journey.leave)) return false;
  return !latest || latest.isBroken || dash.journey.leave >= latest.journey.leave + DASH_WORTH;
}

/** 막차를 놓친 뒤에 할 수 있는 것. 먼저 나서는 것부터 */
function listWaits({ next, first }: Fallback, overnight: Journey | null, missedAt: number): Option[] {
  const canWait = overnight !== null && overnight.leave >= missedAt;
  // 남은 차가 심야버스 막차뿐이면 같은 길을 두 번 보일 까닭이 없다.
  const isOnlyOvernight = canWait && next !== null && !isWorthwhile(overnight.leave, next.leave);
  return compact([
    toOption("next", isOnlyOvernight ? null : next),
    toOption("overnight", canWait ? overnight : null),
    toOption("first", first)
  ]).sort((a, b) => a.journey.leave - b.journey.leave);
}
