import { dayTypes, type DayType } from "../network/format.ts";
import { toLatLon, toPlane } from "../network/geo.ts";
import { homesOf, type Home, type Plan } from "./plan.ts";

/** 링크에 담긴 약속. 받은 사람에게는 모두 친구 집이다. */
export interface Received {
  homes: Home[];
  day: DayType | null;
  deadline: number | null;
}

/** 집 위치는 주소의 # 뒤에 적는다. 브라우저가 서버로 보내지 않는 자리다. */
export function writeLink(plan: Plan, base: string): string {
  const params = new URLSearchParams();
  for (const { name, place } of homesOf(plan)) {
    const { lat, lon } = toLatLon(place);
    params.append("home", `${lat.toFixed(3)},${lon.toFixed(3)},${name}`);
  }
  if (plan.day) params.set("day", plan.day);
  if (plan.deadline !== null) params.set("until", String(plan.deadline / 3600));
  return `${base}#${params}`;
}

export function readLink(hash: string): Received | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const homes = params.getAll("home").flatMap((text): Home[] => {
    const [lat, lon, ...name] = text.split(",");
    const place = toPlane({ lat: Number(lat), lon: Number(lon) });
    return Number.isFinite(place.x + place.y) ? [{ name: name.join(",") || "친구", place }] : [];
  });
  if (homes.length === 0) return null;
  const until = Number(params.get("until"));
  return {
    homes,
    day: dayTypes.find((day) => day === params.get("day")) ?? null,
    deadline: until > 0 ? until * 3600 : null
  };
}
