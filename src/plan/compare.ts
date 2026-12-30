import type { Journey, Ride } from "../engine/journey.ts";
import { formatDuration, hours } from "./clock.ts";

export const walkOf = ({ legs }: Journey) => legs.reduce((sum, leg) => sum + (leg.mode === "walk" ? leg.seconds : 0), 0);
export const ridesOf = ({ legs }: Journey): Ride[] => legs.filter((leg) => leg.mode === "ride");

export function describeTransfers(journey: Journey): string {
  const rides = ridesOf(journey).length;
  return rides === 1 ? "환승 없음" : `환승 ${rides - 1}번`;
}

/** 두 길이 처음부터 끝까지 같은 차를 타는지 */
export function isSameRides(a: Journey, b: Journey): boolean {
  const ridesKey = (journey: Journey) =>
    ridesOf(journey)
      .map(({ line, stops, depart }) => [line.name, stops[0], stops.at(-1), depart].join())
      .join("|");
  return ridesKey(a) === ridesKey(b);
}

/** 편한 길이 힘든 길보다 무엇이 나은지 */
export function describeEasy(easy: Journey, hard: Journey): string {
  const earlier = formatDuration(hard.leave - easy.leave);
  if (isSameRides(easy, hard)) return `이보다 편한 길이 없어요. 힘든 길과 같은 차를 ${earlier} 일찍 나가서 타요.`;
  return `힘든 길보다 ${earlier} 먼저 나서는 대신 ${savingOf(easy, hard) ?? "차마다 몇 분씩 여유가 있어요"}.`;
}

/** 힘든 길을 고르면 무엇을 얻고 무엇을 치르는지 */
export function describeHard(hard: Journey, easy: Journey): string {
  const later = formatDuration(hard.leave - easy.leave);
  if (isSameRides(easy, hard)) return `편한 길도 같은 차예요. ${later} 더 있는 만큼 여유가 줄어요.`;
  const price = costOf(hard, easy) ?? "차마다 여유가 거의 없어요";
  return `편한 길보다 ${later} 더 있는 대신 ${price}.`;
}

/** 이만큼 넘게 더 걸리면 얼마나 늦게 닿는지도 적는다. */
const LONG_WAY = hours(1);

function costOf(hard: Journey, easy: Journey): string | null {
  const { walk, rides } = differenceOf(hard, easy);
  const costs = [walk > 0 && `${walk}분 더 걷고`, rides > 0 && `${rides}번 더 갈아타고`].filter(Boolean) as string[];
  const isLong = spanOf(hard) - spanOf(easy) >= LONG_WAY;
  if (isLong) return [...costs, `집에는 ${formatDuration(hard.arrive - easy.arrive)} 늦게 닿아요`].join(" ");
  return finish(costs);
}

function savingOf(easy: Journey, hard: Journey): string | null {
  const { walk, rides } = differenceOf(hard, easy);
  return finish([walk > 0 && `${walk}분 덜 걷고`, rides > 0 && `${rides}번 덜 갈아타고`].filter(Boolean) as string[]);
}

const differenceOf = (hard: Journey, easy: Journey) => ({
  walk: Math.round((walkOf(hard) - walkOf(easy)) / 60),
  rides: ridesOf(hard).length - ridesOf(easy).length
});

/** 마지막 말을 문장으로 맺는다. "걷고" → "걸어요" */
function finish(parts: string[]): string | null {
  if (parts.length === 0) return null;
  return parts.join(" ").replace(/걷고$/, "걸어요").replace(/갈아타고$/, "갈아타요");
}

const spanOf = ({ leave, arrive }: Journey) => arrive - leave;

/** 놓친 뒤에 탈 수 있는 두 길 가운데 journey를 고르면 other와 무엇이 다른지. otherName은 "첫차"처럼 부르는 이름이다. */
export function describeWait(journey: Journey, other: Journey, otherName: string): string {
  const [leave, arrive] = [journey.leave - other.leave, journey.arrive - other.arrive];
  const leaves = leave < 0 ? `${formatDuration(-leave)} 먼저 나서서` : `${formatDuration(leave)} 더 있다가 나서서`;
  const arrives = Math.abs(arrive) < 60 ? "비슷하게 닿아요" : `${formatDuration(Math.abs(arrive))} ${arrive < 0 ? "일찍" : "늦게"} 닿아요`;
  return `${otherName}보다 ${leaves} ${arrives}.`;
}
