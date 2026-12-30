import type { DayType } from "../network/format.ts";
import { isHoliday, isLateNight, newsOf } from "./holidays.ts";

/** 시각은 그날 0시부터 센 초다. 새벽 1시는 25시로 이어서 센다. */
export const hours = (count: number) => count * 3600;

/** 첫차가 다니기 시작하면 새 하루로 친다. 막차 시각표도 이때 바뀐다. */
const FIRST_TRAIN = hours(5);
/** 시간 막대의 두 끝 */
export const EVENING = hours(21);
export const DAWN = hours(24) + FIRST_TRAIN;

const SEOUL_OFFSET_MS = hours(9) * 1000;
const DAY_MS = hours(24) * 1000;

/** 어느 시각표로 다니는 날인지. late는 평일 시각표에 늦춘 막차를 더한 날이다. */
export type ServiceDay = DayType | "late";

/** 지금이 어느 날의 밤인지. 새벽 1시면 아직 어제의 밤이다. */
export interface Tonight {
  day: ServiceDay;
  /** 이 밤이 지나고 오는 날. 첫차는 그날 시각표로 다닌다. */
  tomorrow: ServiceDay;
  time: number;
  /** 그 밤이 시작된 날의 0시(한국 시각) */
  midnight: Date;
  /** 시각표에 없는 그날의 운행. 없으면 null */
  news: string | null;
}

export function tonightAt(now: Date): Tonight {
  const sinceEpoch = now.getTime() + SEOUL_OFFSET_MS - FIRST_TRAIN * 1000;
  const dayStart = Math.floor(sinceEpoch / DAY_MS) * DAY_MS;
  const midnight = new Date(dayStart - SEOUL_OFFSET_MS);
  return {
    day: serviceDayOf(new Date(dayStart)),
    tomorrow: serviceDayOf(new Date(dayStart + DAY_MS)),
    time: Math.floor((now.getTime() - midnight.getTime()) / 1000),
    midnight,
    news: newsOf(dateOf(new Date(dayStart)))
  };
}

/** 날짜를 모르고 요일만 골랐을 때 그다음 날 */
export const DAY_AFTER: Record<ServiceDay, DayType> = {
  weekday: "weekday",
  late: "weekday",
  saturday: "holiday",
  holiday: "weekday"
};

const dateOf = (date: Date) => date.toISOString().slice(0, 10);

/** date의 UTC 날짜를 한국 날짜로 읽는다. */
function serviceDayOf(date: Date): ServiceDay {
  const weekday = date.getUTCDay();
  const day = dateOf(date);
  if (weekday === 0 || isHoliday(day)) return "holiday";
  if (weekday === 6) return "saturday";
  return isLateNight(day) ? "late" : "weekday";
}

/** 86,460초를 "00:01"로 적는다. 초는 버려서 실제보다 늦은 시각이 나오지 않게 한다. */
export function formatTime(time: number): string {
  const minutes = Math.floor(time / 60);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

/** "12분 5초", "40초" */
export function formatSeconds(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return [minutes > 0 && `${minutes}분`, `${Math.floor(seconds % 60)}초`].filter(Boolean).join(" ");
}

/** 초를 줄곧 세는 자리에 "4:32", "1:04:32"로 적는다. */
export function formatClock(seconds: number): string {
  const [hour, minute, second] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
  const pad = (value: number) => String(value).padStart(2, "0");
  return hour > 0 ? `${hour}:${pad(minute)}:${pad(second)}` : `${minute}:${pad(second)}`;
}

/** 1km에 400초를 6'40"로 적는다. */
export const formatPace = (pace: number) => `${Math.floor(pace / 60)}'${String(Math.floor(pace % 60)).padStart(2, "0")}"`;

/** "1시간 5분", "12분" */
export function formatDuration(seconds: number): string {
  const minutes = Math.max(Math.floor(seconds / 60), 0);
  const hour = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hour > 0 && `${hour}시간`, (rest > 0 || hour === 0) && `${rest}분`].filter(Boolean).join(" ");
}
