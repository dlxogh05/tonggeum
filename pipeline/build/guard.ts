import type { LineKind, TimetableFile } from "../../src/network/format.ts";

/** 한 번에 이만큼 넘게 줄면 노선 개편이 아니라 덜 받아진 것으로 본다. */
const MIN_KEPT = 0.9;

/** 공공 API가 탈이 난 날에 멀쩡한 시각표를 덮어쓰지 않도록, 노선이 눈에 띄게 줄었으면 멈춘다. */
export function assertNotShrunk(before: TimetableFile, after: TimetableFile): void {
  const kept = countByKind(after);
  for (const [kind, count] of countByKind(before)) {
    const left = kept.get(kind) ?? 0;
    if (left < count * MIN_KEPT) throw new Error(`${kind} 노선이 ${count}개에서 ${left}개로 줄어 멈췄다`);
  }
}

function countByKind({ lines }: TimetableFile): Map<LineKind, number> {
  const counts = new Map<LineKind, number>();
  for (const { kind } of lines) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return counts;
}
