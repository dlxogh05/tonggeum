import type { StopCurfews } from "../engine/night.ts";
import { DAWN, EVENING } from "../plan/clock.ts";

/** 저녁부터 새벽까지 1분마다, 그때 나서도 막차나 심야버스로 집에 갈 수 있는 정류장의 수 */
export type Lit = Record<keyof StopCurfews, Uint32Array>;

export const countLit = ({ last, overnight }: StopCurfews): Lit => ({
  last: countAfter(last),
  overnight: countAfter(overnight)
});

/** 1분마다, 그 시각까지 끊기지 않은 곳의 수 */
export function countAfter(curfews: Int32Array): Uint32Array {
  const lit = new Uint32Array((DAWN - EVENING) / 60 + 1);
  for (const curfew of curfews) {
    if (curfew < EVENING) continue;
    lit[Math.min(Math.floor((curfew - EVENING) / 60), lit.length - 1)]++;
  }
  // 새벽까지 켜져 있는 곳은 그 앞의 모든 시각에도 켜져 있다.
  for (let minute = lit.length - 2; minute >= 0; minute--) lit[minute] += lit[minute + 1];
  return lit;
}
