import { readLink } from "./link.ts";
import { MAX_FRIENDS, type Home, type Plan } from "./plan.ts";

const STORAGE_KEY = "tonggeum";
const EMPTY: Plan = { mine: null, friends: [], day: null, deadline: null };

/** 저장해 둔 내 집에, 링크로 받은 친구들 집을 합친다. */
export function openPlan(): Plan {
  const saved = loadPlan();
  const received = readLink(location.hash);
  if (!received) return saved;
  history.replaceState(null, "", location.pathname + location.search);
  const friends = received.homes.filter((home) => !saved.mine || !isSameHome(home, saved.mine));
  return { ...saved, friends: friends.slice(0, MAX_FRIENDS), day: received.day, deadline: received.deadline };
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
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") };
  } catch {
    return EMPTY;
  }
}

/** 링크에는 100m쯤 되는 자리까지만 적으므로 조금 어긋나도 같은 집으로 본다. */
function isSameHome(a: Home, b: Home): boolean {
  return Math.hypot(a.place.x - b.place.x, a.place.y - b.place.y) < 150;
}
