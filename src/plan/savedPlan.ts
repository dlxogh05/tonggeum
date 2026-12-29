import { readLink } from "./link.ts";
import { EMPTY_PLAN, MAX_FRIENDS, type Home, type Plan } from "./plan.ts";

const STORAGE_KEY = "tonggeum";

export interface Opened {
  plan: Plan;
  /** 링크로 받은 만나는 곳 */
  meetAt: Home | null;
}

/** 저장해 둔 내 집에, 링크로 받은 친구들 집을 합친다. */
export function openPlan(): Opened {
  const saved = loadPlan();
  const received = readLink(location.hash);
  if (!received) return { plan: saved, meetAt: null };
  history.replaceState(null, "", location.pathname + location.search);
  const { homes, meetAt, ...conditions } = received;
  const friends = homes.filter((home) => !saved.mine || !isSameHome(home, saved.mine)).slice(0, MAX_FRIENDS);
  return { plan: { ...saved, ...conditions, friends }, meetAt };
}

export function savePlan(plan: Plan): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
  } catch {
    // 저장을 막아 둔 브라우저에서는 이번 방문에만 기억한다.
  }
}

function loadPlan(): Plan {
  try {
    return { ...EMPTY_PLAN, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") };
  } catch {
    return EMPTY_PLAN;
  }
}

/** 링크에는 100m쯤 되는 자리까지만 적으므로 조금 어긋나도 같은 집으로 본다. */
function isSameHome(a: Home, b: Home): boolean {
  return Math.hypot(a.place.x - b.place.x, a.place.y - b.place.y) < 150;
}
