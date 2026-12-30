/** 타러 가는 길에 지금 어떤지. 거리는 실제로 걷게 될 m, 시각은 초다. */
export interface Situation {
  now: number;
  /** 타는 곳까지 남은 거리 */
  meters: number;
  /** 역이면 땅에서 승강장까지 걷는 시간. 뛰면 절반이 든다. */
  access: number;
  /** 가는 길의 신호등에서 기다릴 시간 */
  waiting: number;
  /** 신호등에 멈춘 때까지 넣은 빠르기(m/s). 아직 모르면 null */
  speed: number | null;
  /** 내가 1km를 뛰는 데 걸리는 시간 */
  pace: number;
}

export interface Reach {
  /** 지금처럼 가면 타는 곳에 닿는 시각 */
  steady: number;
  /** 신호에 걸리지 않고 뛰면 닿는 시각. 이보다 먼저 오는 차는 놓친다. */
  running: number;
}

export interface Chase {
  /** 지금처럼 가면 차가 오기까지 남는 시간. 모자라면 음수 */
  spare: number;
  /** 놓치지 않으려면 1km를 몇 초에 가야 하는지. 이미 늦었으면 0 */
  needed: number;
  /** 지금처럼 가면 되는지, 서둘러야 하는지, 뛰어야 하는지, 뛰어도 놓치는지 */
  verdict: "easy" | "hurry" | "run" | "missed";
}

/** 아직 빠르기를 모를 때는 걷는 것으로 본다. 직선 1m에 1.1초, 길은 직선보다 35% 길다. */
const WALKING = 1.35 / 1.1;
/** 신호에 걸려 서 있어도 언제까지나 서 있는 것은 아니다. */
const SLOWEST = 0.6;
/**
 * 신호등 하나에서 기다리는 시간. 보행신호는 2분 남짓에 한 번 30초쯤 켜지므로 아무 때나 닿으면 평균 35초쯤 기다린다.
 * 켜져 있을 때 맞춰 뛰기도 해서 조금 줄여 잡는다.
 */
export const SIGNAL_WAIT = 30;
/** 1km를 이보다 빨리 가면 뛰는 것이다. */
export const RUNNING_PACE = 8.5 * 60;
/** 1km를 이만큼에 가면 빠른 걸음이다. 더 빨라야 하면 뛴다. */
export const BRISK_WALK = 9 * 60;
/** 차가 조금 일찍 오거나 개찰구에서 막힐 수 있으니 이만큼은 먼저 닿는다. */
export const MARGIN = 30;
/** 이만큼 남으면 넉넉하다. */
const PLENTY = 90;

export function reachOf({ now, meters, access, waiting, speed, pace }: Situation): Reach {
  const going = Math.max(speed ?? WALKING, SLOWEST);
  return {
    steady: now + meters / going + waiting + (going >= 1000 / RUNNING_PACE ? access / 2 : access),
    running: now + meters / Math.max(going, 1000 / pace) + access / 2
  };
}

/** arrival에 오는 차를 탈 수 있는지 */
export function chase(situation: Situation, arrival: number): Chase {
  const { now, meters, access, waiting } = situation;
  const { steady, running } = reachOf(situation);
  const spare = arrival - steady;
  const neededAfter = (down: number) => Math.max(arrival - MARGIN - now - waiting - down, 0) / Math.max(meters / 1000, 0.001);
  const walking = neededAfter(access);
  const needed = walking >= BRISK_WALK ? walking : neededAfter(access / 2);
  const verdict = spare >= PLENTY ? "easy" : needed >= BRISK_WALK ? "hurry" : running <= arrival ? "run" : "missed";
  return { spare, needed, verdict };
}
