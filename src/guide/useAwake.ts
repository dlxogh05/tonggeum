import { useEffect } from "react";

/** 길안내를 보는 동안 화면이 꺼지지 않게 한다. 다른 앱에 다녀오면 풀려서 다시 켠다. */
export function useAwake(): void {
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let isOver = false;
    const hold = async () => {
      if (document.hidden) return;
      // 배터리가 모자라면 기기가 거절한다. 그때는 화면이 꺼지는 대로 둔다.
      const held = await navigator.wakeLock.request("screen").catch(() => null);
      if (isOver) held?.release();
      else lock = held;
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      isOver = true;
      document.removeEventListener("visibilitychange", hold);
      lock?.release();
    };
  }, []);
}
