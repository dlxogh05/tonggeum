import type { Journey } from "../engine/journey.ts";
import type { Meeting } from "../engine/meeting.ts";
import type { DayType } from "../network/format.ts";
import type { Point } from "../network/geo.ts";

/** 화면이 계산 작업자에게 시킬 수 있는 일 */
export interface Tasks {
  /** 그날의 시각표를 펼쳐 두고, 정류장마다 노선이 얼마나 많은지(0~1) 알려 준다. */
  openTimetable(question: { day: DayType }): Float32Array;
  /** 집마다 막차 시각을 구한다. 여러 집이면 정류장마다 가장 이른 시각을 남긴다. */
  findCurfews(question: Question): { curfews: Int32Array; meetings: Meeting[] };
  /** place에서 집마다 돌아가는 막차 길 */
  findJourneys(question: Question & { place: Point }): Journey[][];
}

export interface Question {
  day: DayType;
  homes: Point[];
  /** 집에 닿아야 하는 시각(초) */
  deadline: number;
}

export type TaskName = keyof Tasks;
export type Input<T extends TaskName> = Parameters<Tasks[T]>[0];
export type Output<T extends TaskName> = ReturnType<Tasks[T]>;

export interface TaskRequest<T extends TaskName = TaskName> {
  id: number;
  name: T;
  input: Input<T>;
}

export type TaskResponse = { id: number; output: Output<TaskName> } | { id: number; error: string };
