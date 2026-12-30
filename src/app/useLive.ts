import { useEffect, useMemo, useState } from "react";
import { firstRide, liveQuery, look, type Live } from "../live/approaching.ts";
import type { LiveBuses, LiveTrains } from "../live/live.ts";
import type { Stops } from "../network/network.ts";
import { tonightAt } from "../plan/clock.ts";
import type { Option } from "../ui/PlaceCard.tsx";

/** 탈 시각이 이만큼 안으로 들어왔을 때만 묻는다. 막차는 늦게 오곤 해서 조금 지난 뒤에도 묻는다. */
const SOON = 40 * 60;
/** 나설 때까지 이만큼도 안 남았으면 자주 묻는다. */
const URGENT = 10 * 60;

interface Watch {
  stops: Stops | null;
  now: number | null;
  watched: Option["kind"];
  /** 탈 시각이 이만큼 안이면 묻는다. */
  within?: number;
}

/**
 * 길마다, 처음 탈 차가 지금 어디쯤 있는지. 모르면 null
 * 공공데이터는 하루에 물을 수 있는 횟수가 정해져 있어서, 펼쳐 둔 길(watched)이 급할 때만 자주 묻는다. 견주기만 하는 길은 드물게 묻는다.
 */
export function useLive(
  options: readonly (Option | null)[],
  { stops, now, watched, within = SOON }: Watch
): (Live | null)[] {
  const queryOf = (option: Option | null) => {
    const ride = option && firstRide(option.journey);
    if (!ride || !stops || now === null || Math.abs(ride.depart - now) >= within) return null;
    // 지나간 때에 나서 보는 길에는 지금 오는 차를 댈 수 없다.
    const isPast = option.kind === "now" && option.journey.leave <= now - 60;
    return isPast ? null : liveQuery(ride, stops);
  };
  const queries = options.map(queryOf);
  const answers = useAnswersTo(
    queries,
    queries.filter((_, i) => options[i]?.kind === watched && !options[i].isSpare && options[i].journey.leave - now! < URGENT)
  );
  return useMemo(
    () =>
      options.map((option, i) => {
        const answer = answers.get(queries[i] ?? "");
        return option && stops && answer ? look(option.journey, stops, answer.body, answer.at, option.kind !== "now") : null;
      }),
    [options, stops, answers, queries.join()]
  );
}

interface LiveAnswer<Body> {
  body: Body;
  /** 받은 시각(초) */
  at: number;
}

const ASK_EVERY_MS = 20_000;
/** 급하지 않은 것은 이만큼에 한 번 묻는다. */
const GLANCE_ROUNDS = 3;
/** 새 답을 이만큼 못 받으면 버린다. 그사이 차가 지나갔을 수 있다. */
const STALE_SECONDS = 90;

/** 화면을 보고 있는 동안 되풀이해서 묻고, 물음마다 가장 최근 답을 준다. often에 든 것은 더 자주 묻는다. */
function useAnswersTo(
  queries: readonly (string | null)[],
  often: readonly (string | null)[]
): ReadonlyMap<string, LiveAnswer<LiveBuses | LiveTrains>> {
  const [answers, setAnswers] = useState<ReadonlyMap<string, LiveAnswer<LiveBuses | LiveTrains>>>(new Map());
  // 배열은 그릴 때마다 새로 생기니 내용으로 견준다.
  const [allKey, oftenKey] = [queries, often].map((each) => [...new Set(each)].filter((query) => query !== null).join("\n"));
  useEffect(() => {
    if (!allKey) return;
    let timer = 0;
    let round = 0;
    const leaving = new AbortController();
    const refresh = async () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const due = round++ % GLANCE_ROUNDS === 0 ? allKey : oftenKey;
      await Promise.all(
        due.split("\n").map(async (query) => {
          const received = query && (await askLive<LiveBuses | LiveTrains>(query, leaving.signal).catch(() => null));
          if (leaving.signal.aborted) return;
          setAnswers((before) => {
            const kept = [...before].filter(([, { at }]) => secondsNow() - at < STALE_SECONDS);
            return new Map(received ? [...kept, [query, received]] : kept);
          });
        })
      );
      if (!leaving.signal.aborted) timer = window.setTimeout(refresh, ASK_EVERY_MS);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh, { signal: leaving.signal });
    return () => {
      leaving.abort();
      clearTimeout(timer);
    };
  }, [allKey, oftenKey]);
  return answers;
}

export const secondsNow = () => tonightAt(new Date()).time;

export async function askLive<Body>(query: string, signal: AbortSignal): Promise<LiveAnswer<Body>> {
  const response = await fetch(`${import.meta.env.BASE_URL}api/live?${query}`, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  // 여럿이 나눠 쓰는 답은 몇 초 전에 만들어졌을 수 있다.
  return { body, at: secondsNow() - Number(response.headers.get("age") ?? 0) };
}
