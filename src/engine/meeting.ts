import type { Point } from "../network/geo.ts";
import { NEVER } from "./curfew.ts";
import { leaveByAt, type Night } from "./night.ts";

/** 여럿이 모일 동네 하나 */
export interface Meeting {
  /** 후보 목록에서의 순번 */
  area: number;
  /** 사람마다 막차로 가려면 이 동네를 나서야 하는 시각 */
  leaveBy: number[];
  /** 다 같이 있을 수 있는 시각. 가장 먼저 일어나는 사람에게 맞춘다. */
  until: number;
  /** 심야버스까지 타면 다 같이 있을 수 있는 시각. 막차가 끊긴 뒤에 심야버스가 없으면 until과 같다. */
  overnight: number;
}

/** 다 같이 가장 늦게까지 있을 수 있는 동네부터 늘어놓는다. 누구 하나라도 집에 못 가는 동네는 뺀다. */
export function rankMeetings(everyone: readonly Night[], areas: readonly Point[]): Meeting[] {
  return areas
    .map((place, area) => {
      const each = everyone.map((night) => leaveByAt(night, place));
      const leaveBy = each.map(({ last }) => last);
      const overnight = Math.min(...each.map((one) => one.overnight));
      return { area, leaveBy, until: Math.min(...leaveBy), overnight };
    })
    .filter(({ until }) => until !== NEVER)
    .sort((a, b) => b.until - a.until || b.overnight - a.overnight || a.area - b.area);
}
