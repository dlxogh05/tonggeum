import { useLayoutEffect, useState, type RefObject } from "react";
import type { Padding } from "../map/camera.ts";

type Panel = RefObject<HTMLElement | null>;

/** 지도 위에 얹은 것들이 가리는 가장자리. 넓은 화면에서는 왼쪽과 아래, 폰에서는 위와 아래다. */
export function useCoveredEdges({ side, sheet, timeBar }: { side: Panel; sheet: Panel; timeBar: Panel }): Padding {
  const [padding, setPadding] = useState<Padding>({ top: 0, right: 0, bottom: 0, left: 0 });
  useLayoutEffect(() => {
    const panels = [side.current!, sheet.current!, timeBar.current!];
    const measure = () => {
      const [sideBox, sheetBox, timeBox] = panels.map((panel) => panel.getBoundingClientRect());
      const isBeside = sideBox.width < innerWidth;
      setPadding({
        top: isBeside ? 0 : sideBox.bottom,
        right: 0,
        bottom: innerHeight - (isBeside ? timeBox.top : sheetBox.top),
        left: isBeside ? sideBox.right : 0
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const panel of panels) observer.observe(panel);
    addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      removeEventListener("resize", measure);
    };
  }, [side, sheet, timeBar]);
  return padding;
}
