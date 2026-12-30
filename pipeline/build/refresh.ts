import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { readJson, save } from "../collect/http.ts";
import { koreanDate } from "../koreanDate.ts";

/** npm run collect로 받은 원본에서 만든 것 */
export type Collected<T> = T & {
  /** 원본을 받은 날 "2026-12-28" */
  collectedOn: string;
};

/**
 * 서울·인천 버스와 1~9호선은 인증키가 있어야 받을 수 있다. 원본을 새로 받은 것만 다시 만들어 남기고,
 * 받지 못한 것은 지난번에 남긴 것을 쓴다.
 */
export async function refresh<T>(
  rawFile: string,
  keptFile: string,
  build: (collectedAt: Date, kept: T | null) => Promise<T>
): Promise<Collected<T>> {
  if (!existsSync(rawFile)) return readJson<Collected<T>>(keptFile);
  const { mtime } = await stat(rawFile);
  const kept = existsSync(keptFile) ? await readJson<T>(keptFile) : null;
  const collected = { collectedOn: koreanDate(mtime), ...(await build(mtime, kept)) };
  await save(keptFile, JSON.stringify(collected));
  return collected;
}
