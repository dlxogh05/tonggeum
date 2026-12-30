import { useEffect, useMemo, useState } from "react";
import { askLive, secondsNow } from "../app/useLive.ts";
import { loadData } from "../data/index.ts";
import type { LiveSignals } from "../live/live.ts";
import { crossroadOf, signalOf, type Crossing } from "../live/signals.ts";
import type { CrossroadsFile } from "../network/format.ts";
import { pointAt } from "../streets/graph.ts";
import type { Signal } from "./chase.ts";
import type { Guidance } from "./useWalk.ts";

/** 이만큼(m) 안에 든 신호등만 묻는다. 하루에 1,000번까지만 답해 준다. */
const ASK_WITHIN = 100;
/** 색이 바뀌고 이만큼(초) 지나서 다시 묻는다. 받는 신호가 5초까지 묵은 것이라, 더 일찍 물으면 옛 신호가 온다. */
const SETTLE = 6;
/** 바뀔 때가 멀거나 알 수 없어도 이만큼(초)에 한 번은 묻는다. */
const ASK_EVERY = 60;

/** 걷다가 만날 첫 신호등이 언제 바뀌는지. 멀거나 알 수 없으면 null */
export function useSignal(guidance: Guidance | null, time: number): Signal | null {
  const walk = guidance?.going.walk;
  const progress = guidance?.going.progress;
  const next = progress?.ahead.find(({ over }) => over === "신호등 횡단보도");
  const isNear = next !== undefined && next.at - progress!.at <= ASK_WITHIN;
  const at = isNear ? next.at : null;
  const end = isNear ? next.end! : null;

  const [crossroads, setCrossroads] = useState<CrossroadsFile>([]);
  useEffect(() => {
    // 받지 못하면 신호등 시간 없이 안내한다.
    if (isNear) loadData("crossroads").then(setCrossroads, () => {});
  }, [isNear]);

  const target = useMemo(() => {
    if (!walk || at === null || end === null) return null;
    const crossing: Crossing = { from: pointAt(walk.path, at), to: pointAt(walk.path, end) };
    const crossroad = crossroadOf(crossing, crossroads);
    return crossroad && { crossing, crossroad };
  }, [walk, at, end, crossroads]);

  const [signal, setSignal] = useState<{ isGreen: boolean; until: number } | null>(null);
  useEffect(() => {
    if (!target) return;
    let timer = 0;
    const leaving = new AbortController();
    const refresh = async () => {
      if (document.hidden) {
        timer = window.setTimeout(refresh, SETTLE * 1000);
        return;
      }
      const answer = await askLive<LiveSignals>(`crossroad=${target.crossroad.id}`, leaving.signal).catch(() => null);
      if (leaving.signal.aborted) return;
      const found = answer && signalOf(target.crossing, target.crossroad.place, answer.body.signals);
      setSignal(found && { isGreen: found.isGreen, until: answer.at + found.seconds });
      const wait = found ? answer.at + found.seconds + SETTLE - secondsNow() : ASK_EVERY;
      timer = window.setTimeout(refresh, Math.min(Math.max(wait, SETTLE), ASK_EVERY) * 1000);
    };
    refresh();
    return () => {
      leaving.abort();
      clearTimeout(timer);
      setSignal(null);
    };
  }, [target]);

  return signal && signal.until > time ? { isGreen: signal.isGreen, left: signal.until - time } : null;
}
