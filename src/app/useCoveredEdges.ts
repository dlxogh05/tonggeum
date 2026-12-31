import { useLayoutEffect, useState, type RefObject } from "react";
import type { Padding } from "../map/camera.ts";

type Panel = RefObject<HTMLElement | null>;

/** innerWidth는 정수로 반올림된 값이라, 폭이 411.4px인 폰에서는 꽉 찬 판도 1px 안쪽으로 모자라 보인다. */
const ROUNDING = 1;

/** 지도 위에 얹은 것들이 가리는 가장자리. 넓은 화면에서는 왼쪽과 아래, 폰에서는 위와 아래다. */
export function useCoveredEdges({ side, sheet, timeBar }: { side: Panel; sheet: Panel; timeBar: Panel }): Padding {
  const [padding, setPadding] = useState<Padding>({ top: 0, right: 0, bottom: 0, left: 0 });
  useLayoutEffect(() => {
    const panels = [side.current!, sheet.current!, timeBar.current!];
    const measure = () => {
      const [sideBox, sheetBox, timeBox] = panels.map((panel) => panel.getBoundingClientRect());
      const isBeside = innerWidth - sideBox.width > ROUNDING;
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
