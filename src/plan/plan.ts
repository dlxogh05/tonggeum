import type { DayType } from "../network/format.ts";
import type { Point } from "../network/geo.ts";

export interface Home {
  name: string;
  place: Point;
}

/** 누가 어디로 돌아가야 하는지 */
export interface Plan {
  /** 내 집. 아직 정하지 않았으면 null */
  mine: Home | null;
  friends: Home[];
  /** 어느 날 시각표로 볼지. null이면 오늘 */
  day: DayType | null;
  /** 집에 들어가야 하는 시각(초). null이면 막차로 들어가면 된다. */
  deadline: number | null;
  /** 한 번에 걸을 수 있는 시간(초). null이면 집까지 30분쯤 걷는 길도 찾는다. */
  maxWalk: number | null;
  /** 급할 때 1km를 몇 초에 뛰는지 */
  pace: number;
  /** 길안내를 하며 잰 페이스. 아직 뛴 적이 없으면 null */
  measuredPace: number | null;
}

export const EMPTY_PLAN: Plan = {
  mine: null,
  friends: [],
  day: null,
  deadline: null,
  maxWalk: null,
  pace: 7.5 * 60,
  measuredPace: null
};

export const MAX_FRIENDS = 5;

export const homesOf = ({ mine, friends }: Pick<Plan, "mine" | "friends">): Home[] =>
  mine ? [mine, ...friends] : friends;
