import { formatTime } from "./clock.ts";
import type { Home } from "./plan.ts";
import type { Ways } from "../worker/messages.ts";

/** 다 같이 헤어지는 때 */
export interface Parting {
  /** 이때 나서면 모두 집에 갈 수 있다. */
  until: number;
  /** 막차가 가장 이른 집 */
  first: Home;
}

/** 집마다 돌아가는 길에서 헤어질 시각을 구한다. 누구 하나라도 갈 수 없으면 null */
export function partingOf(homes: readonly Home[], everyone: readonly Pick<Ways, "last">[]): Parting | null {
  let parting: Parting | null = null;
  for (const [i, { last }] of everyone.entries()) {
    if (last.length === 0) return null;
    const until = last[0].leave;
    if (!parting || until < parting.until) parting = { until, first: homes[i] };
  }
  return parting;
}

/** 친구에게 보낼 말 */
export function invitationTo(place: string, { until, first }: Parting, isGroup: boolean): string {
  return isGroup
    ? `${place}에서 ${formatTime(until)}에 해산하면 모두 막차로 집에 가요.\n먼저 일어날 사람: ${first.name}`
    : `${place}에서 ${formatTime(until)}까지 있을 수 있어요.\n친구 집을 넣으면 다 같이 해산할 시각이 나와요.`;
}
