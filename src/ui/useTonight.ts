import { useEffect, useState } from "react";
import { tonightAt, type Tonight } from "../plan/clock.ts";

/** 지금 시각. 화면을 켜 둔 동안 refreshMs마다 따라 흐른다. */
export function useTonight(refreshMs: number): Tonight {
  const [tonight, setTonight] = useState(() => tonightAt(new Date()));
  useEffect(() => {
    const refresh = () => setTonight(tonightAt(new Date()));
    const timer = setInterval(refresh, refreshMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refreshMs]);
  return tonight;
}
