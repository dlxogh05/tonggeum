import { useEffect, useState } from "react";
import { toPlane } from "../network/geo.ts";
import { tonightAt } from "../plan/clock.ts";
import { addFix, type Fix } from "./pace.ts";

/** 위치를 켜 둔 동안 잰 것. problem은 위치를 쓸 수 없는 까닭이다. */
export interface Whereabouts {
  fixes: readonly Fix[];
  problem: "denied" | "unavailable" | null;
}

/** 길안내를 하는 동안 내 위치를 따라간다. 위치는 이 기기 안에서만 쓴다. */
export function useWhereabouts(): Whereabouts {
  const [fixes, setFixes] = useState<readonly Fix[]>([]);
  const [problem, setProblem] = useState<Whereabouts["problem"]>(null);
  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setProblem("unavailable");
      return;
    }
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const place = toPlane({ lat: coords.latitude, lon: coords.longitude });
        const { accuracy, speed } = coords;
        setProblem(null);
        // 기기가 적어 주는 시각은 믿을 수 없는 것이 있어서 받은 시각을 쓴다.
        const now = new Date();
        const at = tonightAt(now).time + now.getMilliseconds() / 1000;
        setFixes((before) => addFix(before, { at, place, accuracy, speed }));
      },
      (error) => setProblem(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20_000 }
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, []);
  return { fixes, problem };
}
