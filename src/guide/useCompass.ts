import { useEffect, useState } from "react";

/** 사파리만 아는 것들 */
interface SafariOrientation extends DeviceOrientationEvent {
  /** 북쪽에서 시계 방향으로 잰 각 */
  webkitCompassHeading?: number;
}
type AskingOrientation = typeof DeviceOrientationEvent & { requestPermission?(): Promise<PermissionState> };

/** 아이폰은 단추를 누른 때에만 나침반을 써도 되는지 물을 수 있다. */
export function askCompass(): void {
  if ("DeviceOrientationEvent" in window) (DeviceOrientationEvent as AskingOrientation).requestPermission?.().catch(() => {});
}

/** 이보다 조금(도) 돌아간 것은 손이 떨린 것이다. */
const TREMBLE = 4;

/** 폰의 위쪽이 가리키는 방향(도). 나침반이 없으면 null */
export function useCompass(): number | null {
  const [heading, setHeading] = useState<number | null>(null);
  useEffect(() => {
    const listen = (event: SafariOrientation) => {
      const { webkitCompassHeading, absolute, alpha } = event;
      const measured = webkitCompassHeading ?? (absolute && alpha !== null ? 360 - alpha : null);
      if (measured === null) return;
      const next = (measured + (screen.orientation?.angle ?? 0)) % 360;
      setHeading((before) => (before !== null && Math.abs(((next - before + 540) % 360) - 180) < TREMBLE ? before : next));
    };
    // 안드로이드는 북쪽을 아는 것을 따로 보내고, 아이폰은 한 가지에 넣어 보낸다.
    const names = ["deviceorientationabsolute", "deviceorientation"] as const;
    for (const name of names) window.addEventListener(name, listen as EventListener);
    return () => {
      for (const name of names) window.removeEventListener(name, listen as EventListener);
    };
  }, []);
  return heading;
}
