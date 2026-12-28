/** 막차까지 이만큼 남으면 불빛이 가장 밝다(초). 그 뒤로 호박색을 거쳐 잿불로 식는다. */
export const LAMP_LEFT = 90 * 60;
export const AMBER_LEFT = 27 * 60;

/** 막차까지 left초 남은 곳의 불빛 색. 지도와 같은 빠르기로 식는다. */
export function glowOf(left: number): string {
  if (left < 0) return "var(--ink-dim)";
  if (left < AMBER_LEFT) return mix("--amber", "--ember", left / AMBER_LEFT);
  return mix("--lamp", "--amber", Math.min((left - AMBER_LEFT) / (LAMP_LEFT - AMBER_LEFT), 1));
}

const mix = (warm: string, cool: string, share: number) =>
  `color-mix(in oklab, var(${warm}) ${Math.round(share * 100)}%, var(${cool}))`;
