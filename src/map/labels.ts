import type { Point } from "../network/geo.ts";
import { toScreen, type Camera, type Viewport } from "./camera.ts";
import { LetterWidths } from "./letterWidths.ts";
import type { Palette } from "./palette.ts";

export interface Label {
  name: string;
  place: Point;
  kind: "district" | "area" | "neighborhood" | "station" | "stop";
  /** 이때가 지나면 심야버스로도 집에 갈 수 없다. 알면 그 뒤에 이름을 흐리게 쓴다. */
  until?: number;
}

/** time에도 집에 갈 수 있는 곳인지. 끊기는 시각을 모르면 켜진 것으로 본다. */
export const isLit = (until: number | undefined, time = 0) => until === undefined || until >= time;

/** 이만큼 다가가야 이름이 보인다. */
const MIN_ZOOM: Record<Label["kind"], number> = {
  district: 0,
  area: 0.006,
  neighborhood: 0.075,
  station: 0.1,
  stop: 0.5
};

const SIZE: Record<Label["kind"], number> = { district: 12, area: 13, neighborhood: 12, station: 12, stop: 12 };
/** 글자 둘레에 비워 두는 폭 */
const GAP = { x: 22, y: 9 };

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** 이름표를 앞에 있는 것부터 놓고, 먼저 놓은 것과 겹치면 건너뛴다. */
export class Labels {
  private readonly letterWidths = new LetterWidths();

  draw(
    context: CanvasRenderingContext2D,
    camera: Camera,
    viewport: Viewport,
    palette: Palette,
    { labels, time, taken }: { labels: Iterable<Label>; time: number; taken: Box[] }
  ): void {
    const boxes = [...taken];
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    context.lineWidth = 3.5;
    context.strokeStyle = palette.land;
    for (const label of labels) {
      if (camera.zoom < MIN_ZOOM[label.kind]) continue;
      const spot = toScreen(camera, viewport, label.place);
      if (spot.x < -40 || spot.x > viewport.width + 40 || spot.y < -20 || spot.y > viewport.height + 20) continue;

      const size = SIZE[label.kind];
      context.font = `${label.kind === "area" ? 500 : 400} ${size}px ${palette.font}`;
      const half = (this.letterWidths.of(context, label.name, size) + GAP.x) / 2;
      const box = {
        left: spot.x - half,
        right: spot.x + half,
        top: spot.y - size / 2 - GAP.y,
        bottom: spot.y + size / 2 + GAP.y
      };
      if (boxes.some((other) => overlaps(box, other))) continue;
      boxes.push(box);

      const lit = isLit(label.until, time);
      context.fillStyle = label.kind === "area" && lit ? palette.ink : palette.dim;
      context.globalAlpha = lit ? 1 : 0.55;
      context.strokeText(label.name, spot.x, spot.y);
      context.fillText(label.name, spot.x, spot.y);
    }
    context.globalAlpha = 1;
  }

  /** 글꼴이 바뀌면 폭을 다시 잰다. */
  forgetWidths(): void {
    this.letterWidths.forget();
  }
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
