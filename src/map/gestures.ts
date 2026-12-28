import type { Point } from "../network/geo.ts";

export interface GestureHandlers {
  /** 지도에 손이 닿은 순간 */
  onTouch(): void;
  onPan(dx: number, dy: number): void;
  onZoom(spot: Point, factor: number): void;
  onTap(spot: Point): void;
}

/** 이보다 덜 움직였으면 끈 것이 아니라 누른 것이다. */
const TAP_SLOP = 8;
const DOUBLE_TAP_MS = 280;
const WHEEL_SPEED = 0.0016;
/** 1ms마다 남는 속도. 손을 뗀 뒤 0.5초쯤 미끄러진다. */
const GLIDE_DECAY = 0.994;

/** 끌기, 두 손가락 확대, 휠, 누르기를 듣는다. 돌려준 함수를 부르면 그만 듣는다. */
export function listenGestures(element: HTMLElement, handlers: GestureHandlers): () => void {
  const pointers = new Map<number, Point>();
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let moved = 0;
  let velocity: Point = { x: 0, y: 0 };
  let lastMoveAt = 0;
  let glide = 0;
  let lastTap: { spot: Point; at: number } | null = null;

  const spotOf = (event: MouseEvent): Point => {
    const { left, top } = element.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };

  const startGlide = () => {
    let before = performance.now();
    const step = (now: number) => {
      const elapsed = now - before;
      before = now;
      velocity = { x: velocity.x * GLIDE_DECAY ** elapsed, y: velocity.y * GLIDE_DECAY ** elapsed };
      if (Math.hypot(velocity.x, velocity.y) < 0.02) return;
      handlers.onPan(velocity.x * elapsed, velocity.y * elapsed);
      glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  };

  const tap = (spot: Point, at: number) => {
    if (lastTap && at - lastTap.at < DOUBLE_TAP_MS && apart(lastTap.spot, spot) < TAP_SLOP * 3) {
      lastTap = null;
      handlers.onZoom(spot, 2);
      return;
    }
    lastTap = { spot, at };
    handlers.onTap(spot);
  };

  element.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      element.setPointerCapture(event.pointerId);
      cancelAnimationFrame(glide);
      if (pointers.size === 0) moved = 0;
      pointers.set(event.pointerId, spotOf(event));
      velocity = { x: 0, y: 0 };
      lastMoveAt = event.timeStamp;
      handlers.onTouch();
    },
    options
  );

  element.addEventListener(
    "pointermove",
    (event) => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const spot = spotOf(event);
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      pointers.set(event.pointerId, spot);
      if (other) {
        moved = Infinity;
        const middle = halfway(spot, other);
        const middleBefore = halfway(before, other);
        handlers.onPan(middle.x - middleBefore.x, middle.y - middleBefore.y);
        handlers.onZoom(middle, apart(spot, other) / Math.max(apart(before, other), 1));
        return;
      }

      const [dx, dy] = [spot.x - before.x, spot.y - before.y];
      moved += Math.hypot(dx, dy);
      if (moved < TAP_SLOP) return;
      const elapsed = Math.max(event.timeStamp - lastMoveAt, 1);
      lastMoveAt = event.timeStamp;
      velocity = { x: velocity.x * 0.4 + (dx / elapsed) * 0.6, y: velocity.y * 0.4 + (dy / elapsed) * 0.6 };
      handlers.onPan(dx, dy);
    },
    options
  );

  const lift = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
    if (event.type === "pointercancel") return;
    if (moved < TAP_SLOP) tap(spotOf(event), event.timeStamp);
    else if (event.timeStamp - lastMoveAt < 60) startGlide();
  };
  element.addEventListener("pointerup", lift, options);
  element.addEventListener("pointercancel", lift, options);

  element.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      cancelAnimationFrame(glide);
      handlers.onTouch();
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      // 트랙패드에서 두 손가락을 벌리면 ctrl을 누른 휠로 들어오고, 한 번에 움직이는 양이 작다.
      handlers.onZoom(spotOf(event), Math.exp(-pixels * WHEEL_SPEED * (event.ctrlKey ? 6 : 1)));
    },
    { ...options, passive: false }
  );

  return () => {
    cancelAnimationFrame(glide);
    controller.abort();
  };
}

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const halfway = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
