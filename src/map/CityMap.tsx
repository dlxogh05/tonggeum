import { useEffect, useImperativeHandle, useRef, type KeyboardEvent, type Ref } from "react";
import type { Point } from "../network/geo.ts";
import { Icon } from "../ui/Icon.tsx";
import type { Padding } from "./camera.ts";
import { MapView, type Scene } from "./mapView.ts";
import "./CityMap.css";

export type CityMapHandle = Pick<MapView, "flyTo" | "widen">;

interface Props {
  scene: Scene;
  /** 다른 것에 가려진 가장자리 */
  padding: Padding;
  onPick(place: Point): void;
  ref: Ref<CityMapHandle>;
}

const PAN_STEP = 90;
const ZOOM_STEP = 1.6;

export function CityMap({ scene, padding, onPick, ref }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<MapView>(null);
  const pick = useRef(onPick);

  useEffect(() => {
    pick.current = onPick;
  });
  useEffect(() => {
    const map = new MapView(root.current!, { onTap: (place) => pick.current(place) });
    view.current = map;
    return () => map.destroy();
  }, []);
  useEffect(() => view.current!.setPadding(padding), [padding]);
  useEffect(() => view.current!.show(scene), [scene]);
  useImperativeHandle(
    ref,
    () => ({
      flyTo: (places, maxZoom) => view.current!.flyTo(places, maxZoom),
      widen: (places) => view.current!.widen(places)
    }),
    []
  );

  const onKeyDown = (event: KeyboardEvent) => {
    const map = view.current!;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => map.panBy(PAN_STEP, 0),
      ArrowRight: () => map.panBy(-PAN_STEP, 0),
      ArrowUp: () => map.panBy(0, PAN_STEP),
      ArrowDown: () => map.panBy(0, -PAN_STEP),
      "+": () => map.zoomBy(ZOOM_STEP),
      "=": () => map.zoomBy(ZOOM_STEP),
      "-": () => map.zoomBy(1 / ZOOM_STEP),
      Enter: () => map.center && onPick(map.center)
    };
    if (!actions[event.key]) return;
    event.preventDefault();
    actions[event.key]();
  };

  return (
    <section className="city-map" aria-label="수도권 지도">
      <div
        ref={root}
        className="canvas"
        role="application"
        tabIndex={0}
        aria-label="방향키로 움직이고 더하기·빼기로 확대해요. 엔터를 누르면 가운데 있는 곳을 골라요."
        onKeyDown={onKeyDown}
      />
      <div className="zoom">
        <button type="button" className="icon-button" aria-label="확대" onClick={() => view.current!.zoomBy(ZOOM_STEP)}>
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="축소"
          onClick={() => view.current!.zoomBy(1 / ZOOM_STEP)}
        >
          <Icon name="minus" />
        </button>
      </div>
    </section>
  );
}
