import { distance, type Point } from "../network/geo.ts";

/** 위치를 한 번 잰 것 */
export interface Fix {
  /** 잰 시각(초) */
  at: number;
  place: Point;
  /** 몇 m까지 어긋날 수 있는지 */
  accuracy: number;
  /** 기기가 잰 빠르기(m/s). 모르면 null */
  speed: number | null;
}

/** 이보다 흐릿한 위치는 빠르기를 재는 데 쓰지 않는다. */
const BLURRY = 40;
/** 지금 빠르기는 이만큼 사이에 간 거리로 잰다. 짧으면 위치가 흔들리는 것까지 빠르기로 잡힌다. */
const MOMENT = 12;
/** 신호등에 멈춘 때까지 넣은 빠르기는 이만큼을 본다. */
const STRETCH = 90;
/** 이만큼은 지켜봐야 빠르기를 안다. */
const ENOUGH = 6;
/** 이보다 느리면 서 있는 것이다(m/s). */
const STANDING = 0.5;
/** 사람이 낼 수 없는 빠르기(m/s)로 튄 위치는 버린다. */
const IMPOSSIBLE = 9;

/** 새로 잰 위치를 더하고 오래된 것은 버린다. */
export function addFix(fixes: readonly Fix[], fix: Fix): Fix[] {
  const before = fixes.at(-1);
  if (fix.accuracy > BLURRY && before) return [...fixes];
  if (before && distance(before.place, fix.place) > IMPOSSIBLE * Math.max(fix.at - before.at, 1) + fix.accuracy) {
    // 튀기 전 것과 이어 재면 엉뚱한 빠르기가 나온다. 새 자리부터 다시 잰다.
    return [fix];
  }
  return [...fixes.filter(({ at }) => fix.at - at <= STRETCH), fix];
}

/** 지금 빠르기(m/s). 서 있으면 0, 아직 모르면 null. 서 있는 기기는 위치를 새로 알려 오지 않는다. */
export function speedNow(fixes: readonly Fix[], now: number): number | null {
  const recent = within(fixes, MOMENT, now);
  if (fixes.length > 0 && recent.length === 0) return 0;
  const reported = recent.flatMap(({ speed }) => (speed === null ? [] : [speed]));
  const speed = reported.length > 1 ? reported.reduce((sum, each) => sum + each, 0) / reported.length : pathSpeed(recent);
  return speed === null ? null : speed < STANDING ? 0 : speed;
}

/** 멈춰 선 때까지 넣은 빠르기(m/s). 아직 모르면 null */
export function speedOverall(fixes: readonly Fix[], now: number): number | null {
  const stretch = within(fixes, STRETCH, now);
  const speed = pathSpeed(stretch);
  if (speed === null) return null;
  const moving = stretch.at(-1)!.at - stretch[0].at;
  return (speed * moving) / Math.max(now - stretch[0].at, moving);
}

const within = (fixes: readonly Fix[], seconds: number, now: number) => fixes.filter(({ at }) => now - at <= seconds);

/** 이만큼(초)씩 끊어서 이은 거리로 잰다. 잴 때마다의 흔들림이 쌓이지 않는다. */
const CHUNK = 5;

function pathSpeed(fixes: readonly Fix[]): number | null {
  const [first] = fixes;
  const last = fixes.at(-1);
  if (!first || !last || last.at - first.at < ENOUGH) return null;
  let meters = 0;
  let from = first;
  for (const fix of fixes) {
    if (fix.at - from.at < CHUNK && fix !== last) continue;
    meters += distance(from.place, fix.place);
    from = fix;
  }
  return meters / (last.at - first.at);
}

/** 1km를 몇 초에 가는지. 서 있으면 null */
export const paceOf = (speed: number | null) => (speed ? 1000 / speed : null);
