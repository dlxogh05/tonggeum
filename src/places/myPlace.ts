import { toPlane, type Point } from "../network/geo.ts";

/** 지금 있는 곳. 위치를 막아 두었거나 잡히지 않으면 실패한다. */
export function findMyPlace(): Promise<Point> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(toPlane({ lat: coords.latitude, lon: coords.longitude })),
      reject,
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 }
    );
  });
}

/** 위치를 써도 된다고 이미 허락했는지. 그러면 묻는 창 없이 바로 찾을 수 있다. */
export async function isAllowed(): Promise<boolean> {
  const permission = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
  return permission?.state === "granted";
}
