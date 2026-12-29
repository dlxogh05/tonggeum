import { formatTime } from "./clock.ts";
import type { Home } from "./plan.ts";
import type { Ways } from "../worker/messages.ts";

/** 다 같이 헤어지는 때 */
export interface Parting {
  /** 이때 나서면 모두 막차로 집에 갈 수 있다. */
  until: number;
  /** 막차가 가장 이른 집 */
  first: Home;
  /** 심야버스까지 타면 이때 나서도 모두 집에 갈 수 있다. */
  overnight: number;
}

/** 집마다 돌아가는 길에서 헤어질 시각을 구한다. 누구 하나라도 갈 수 없으면 null */
export function partingOf(
  homes: readonly Home[],
  everyone: readonly Pick<Ways, "last" | "overnight">[]
): Parting | null {
  if (everyone.some(({ last }) => last.length === 0)) return null;
  const leaves = everyone.map(({ last }) => last[0].leave);
  const until = Math.min(...leaves);
  const overnight = Math.min(...everyone.map(({ last, overnight }) => (overnight ?? last[0]).leave));
  return { until, first: homes[leaves.indexOf(until)], overnight };
}

/** 친구에게 보낼 말 */
export function invitationTo(place: string, { until, first }: Parting, isGroup: boolean): string {
  return isGroup
    ? `${place}에서 ${formatTime(until)}에 해산하면 모두 막차로 집에 가요.\n먼저 일어날 사람: ${first.name}`
    : `${place}에서 ${formatTime(until)}까지 있을 수 있어요.\n친구 집을 넣으면 다 같이 해산할 시각이 나와요.`;
}
