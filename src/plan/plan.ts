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
}

export const MAX_FRIENDS = 5;

export const homesOf = ({ mine, friends }: Plan): Home[] => (mine ? [mine, ...friends] : friends);
