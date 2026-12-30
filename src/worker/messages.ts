import type { Departures } from "../engine/departures.ts";
import type { Journey, Seen } from "../engine/journey.ts";
import type { Meeting } from "../engine/meeting.ts";
import type { StopCurfews } from "../engine/night.ts";
import type { Line } from "../network/format.ts";
import type { Point } from "../network/geo.ts";
import type { ServiceDay } from "../plan/clock.ts";

/** 화면이 계산 작업자에게 시킬 수 있는 일 */
export interface Tasks {
  /** 그날의 시각표를 펼치기 시작한다. 다 펼칠 때까지 기다리지 않고 바로 답한다. */
  prepare(question: { day: ServiceDay }): void;
  /** 그날의 시각표를 펼쳐 두고, 정류장마다 노선이 얼마나 많은지(0~1) 알려 준다. */
  openTimetable(question: { day: ServiceDay }): Float32Array;
  /** 집마다 막차 시각과, 심야버스까지 탈 때의 시각을 구한다. 여러 집이면 정류장마다 가장 이른 시각을 남긴다. */
  findCurfews(question: Question): { curfews: StopCurfews; meetings: Meeting[] };
  /** place에서 집마다 돌아가는 길. pace는 1km를 몇 초에 뛰는지. isAgain은 골목을 늦게 받아 다시 묻는 것이다. */
  findWays(question: { question: Question; place: Point; pace: number; isAgain: boolean }): Ways[];
  /** leave에 나서서 가장 일찍 닿는 길과, 처음 타는 버스가 다른 길들. 갈 수 없으면 비어 있다. */
  findChoices(question: { trip: Trip; leave: number }): Journey[];
  /** 처음 타는 차가 실제로 오는 시각을 알 때 다시 셈한 길. 갈아탈 차를 놓치면 null */
  findSighted(question: { trip: Trip; sightings: Map<number, Sighting> }): Map<number, Journey | null>;
  /** 막차를 놓치고 missedAt부터 할 수 있는 것. 급할 때라 걷기 한도는 따지지 않는다. */
  findFallback(question: { trip: Trip; tomorrow: ServiceDay; missedAt: number }): Fallback;
  /** place와 집 둘레의 골목을 다 잴 때까지 기다린다. 오래 걸려서 그사이의 답이 어림한 것이면 true */
  waitForStreets(question: { day: ServiceDay; place: Point; homes: readonly Point[] }): boolean;
  /** 걷는 구간마다 골목을 따라 지도에 그릴 선. 찾지 못한 구간은 null */
  traceStrolls(question: { day: ServiceDay; ends: Ends[] }): (Point[] | null)[];
  /** 정류장 from에서 to까지 가는 이 노선의 그날 시각표 */
  findDepartures(question: { day: ServiceDay; line: Line; from: number; to: number }): Departures;
}

/** 걷는 구간의 두 끝. 정류장 번호이거나 지도의 한 점이다. */
export type Ends = [from: number | Point, to: number | Point];

export interface Question {
  day: ServiceDay;
  homes: Point[];
  /** 집에 닿아야 하는 시각(초) */
  deadline: number;
  /** 한 번에 이보다 오래(초) 걷는 길은 찾지 않는다. */
  maxWalk: number;
}

export interface Trip extends Pick<Question, "day" | "maxWalk"> {
  place: Point;
  home: Point;
}

/** 시각표로 찾은 길과, 거기서 처음 타는 차를 실제로 보고 알게 된 것 */
export interface Sighting {
  journey: Journey;
  seen: Seen;
  /** 평소에 걸리는 대로 셈한 길인지. 막차 길이면 넉넉히 셈한다. */
  isUsual: boolean;
}

/** 집 한 곳에 돌아가는 길 */
export interface Ways {
  /** 막차 길. 맨 앞이 가장 늦게 나서는 길이고, 뒤로 갈수록 일찍 나서는 대신 덜 갈아탄다. */
  last: Journey[];
  /** 조금 일찍 나서는 대신 덜 걷고 덜 갈아타는 길 */
  easy: Journey | null;
  /** 첫 차까지 뛰어갈 때의 막차 길 */
  dash: Journey | null;
  /** 막차가 끊긴 뒤에도 심야버스로 가는 가장 늦은 길. 막차보다 늦지 않으면 null */
  overnight: Journey | null;
}

export interface Fallback {
  /** 오늘 밤에 남은 차로 집에 가장 일찍 닿는 길. 첫차보다 늦게 닿으면 null */
  next: Journey | null;
  /** 다음 날 시각표의 첫차 길 */
  first: Journey | null;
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
