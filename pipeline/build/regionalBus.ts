import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { readJson, save } from "../collect/http.ts";
import { koreanDate } from "../koreanDate.ts";
import type { Schedule } from "./schedule.ts";

/** 한 지역의 버스 시각표 */
export interface RegionalBus extends Schedule {
  /** 원본을 받은 날 "2026-12-28" */
  collectedOn: string;
}

/**
 * 서울과 인천은 인증키가 있어야 받을 수 있다. 원본을 새로 받은 지역만 시각표를 다시 만들어 남기고,
 * 받지 못한 지역은 지난번에 남긴 것을 쓴다.
 */
export async function refreshBus(
  rawFile: string,
  scheduleFile: string,
  build: () => Promise<Schedule>
): Promise<RegionalBus> {
  if (!existsSync(rawFile)) return readJson<RegionalBus>(scheduleFile);
  const schedule = await build();
  const stops = [...new Map(schedule.stops.map((stop) => [stop.id, stop])).values()];
  const bus = { collectedOn: koreanDate((await stat(rawFile)).mtime), ...schedule, stops };
  await save(scheduleFile, JSON.stringify(bus));
  return bus;
}
