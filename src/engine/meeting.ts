import type { Point } from "../network/geo.ts";
import type { Network } from "../network/network.ts";
import { curfewsAt, isWorthwhile, NEVER, type Curfews } from "./curfew.ts";

/** 여럿이 모일 동네 하나 */
export interface Meeting {
  /** 후보 목록에서의 순번 */
  area: number;
  /** 사람마다 이 동네를 나서야 하는 시각 */
  leaveBy: number[];
  /** 다 같이 있을 수 있는 시각. 가장 먼저 일어나는 사람에게 맞춘다. */
  until: number;
}

/** 다 같이 가장 늦게까지 있을 수 있는 동네부터 늘어놓는다. 누구 하나라도 집에 못 가는 동네는 뺀다. */
export function rankMeetings(network: Network, everyone: readonly Curfews[], areas: readonly Point[]): Meeting[] {
  return areas
    .map((place, area) => {
      const leaveBy = everyone.map((curfews) => latestLeave(network, curfews, place));
      return { area, leaveBy, until: Math.min(...leaveBy) };
    })
    .filter(({ until }) => until !== NEVER)
    .sort((a, b) => b.until - a.until || a.area - b.area);
}

function latestLeave(network: Network, curfews: Curfews, place: Point): number {
  return curfewsAt(network, curfews, place).reduce((latest, time) => (isWorthwhile(time, latest) ? time : latest), NEVER);
}
