import { dayTypes } from "../network/format.ts";
import { toLatLon, toPlane } from "../network/geo.ts";
import { homesOf, type Home, type Plan } from "./plan.ts";

/** 링크에 담긴 약속. 받은 사람에게는 모두 친구 집이다. */
export interface Received extends Pick<Plan, "day" | "deadline" | "maxWalk"> {
  homes: Home[];
  /** 만나는 곳. 고르지 않고 보냈으면 null */
  meetAt: Home | null;
}

/** 집 위치는 주소의 # 뒤에, 100m쯤 되는 자리까지만 적는다. # 뒤는 브라우저가 서버로 보내지 않는다. */
export function writeLink(plan: Plan, meetAt: Home | null, base: string): string {
  const params = new URLSearchParams();
  for (const home of homesOf(plan)) params.append("home", writeSpot(home, 3));
  if (meetAt) params.set("at", writeSpot(meetAt, 5));
  if (plan.day) params.set("day", plan.day);
  if (plan.deadline !== null) params.set("until", String(plan.deadline / 3600));
  if (plan.maxWalk !== null) params.set("walk", String(plan.maxWalk / 60));
  return `${base}#${params}`;
}

export function readLink(hash: string): Received | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const homes = params.getAll("home").flatMap((text) => readSpot(text, "친구") ?? []);
  if (homes.length === 0) return null;
  const until = Number(params.get("until"));
  const walk = Number(params.get("walk"));
  return {
    homes,
    meetAt: readSpot(params.get("at") ?? "", "약속 장소"),
    day: dayTypes.find((day) => day === params.get("day")) ?? null,
    deadline: until > 0 ? until * 3600 : null,
    maxWalk: walk > 0 ? walk * 60 : null
  };
}

function writeSpot({ name, place }: Home, digits: number): string {
  const { lat, lon } = toLatLon(place);
  return `${lat.toFixed(digits)},${lon.toFixed(digits)},${name}`;
}

function readSpot(text: string, unnamed: string): Home | null {
  const [lat, lon, ...name] = text.split(",");
  const place = toPlane({ lat: Number(lat || NaN), lon: Number(lon || NaN) });
  return Number.isFinite(place.x + place.y) ? { name: name.join(",") || unnamed, place } : null;
}
