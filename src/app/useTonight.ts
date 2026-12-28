import { useEffect, useState } from "react";
import { tonightAt, type Tonight } from "../plan/clock.ts";

const REFRESH_MS = 15_000;

/** 지금 시각. 화면을 켜 둔 동안 따라 흐른다. */
export function useTonight(): Tonight {
  const [tonight, setTonight] = useState(() => tonightAt(new Date()));
  useEffect(() => {
    const refresh = () => setTonight(tonightAt(new Date()));
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return tonight;
}
