import { useEffect, useMemo, useState } from "react";
import { loadShapes } from "../data/shapes.ts";
import { pointOf, type Stops } from "../network/network.ts";
import { shapeCell } from "../shapes/format.ts";
import { traceAlong, type Shapes, type Trace } from "../shapes/trace.ts";

const NONE: Shapes = new Map();

/** runs의 정류장들을 잇는 선을 받아 둔다. 다 받기 전에는 곧게 잇는다. */
export function useTrace(stops: Stops | null, runs: readonly (readonly number[])[]): Trace | null {
  const [shapes, setShapes] = useState(NONE);
  const cells = stops ? [...new Set(runs.flat().map((stop) => shapeCell(pointOf(stops, stop))))].sort().join() : "";
  useEffect(() => {
    if (!cells) return;
    let isStale = false;
    // 못 받은 칸이 있어도 받은 데까지는 길을 따라 긋는다.
    Promise.all(cells.split(",").map((cell) => loadShapes(cell).catch(() => NONE))).then((parts) => {
      if (!isStale) setShapes(new Map(parts.flatMap((part) => [...part])));
    });
    return () => {
      isStale = true;
    };
  }, [cells]);
  return useMemo(() => stops && traceAlong(stops, shapes), [stops, shapes]);
}
