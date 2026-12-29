import type { Point } from "../network/geo.ts";
import { toScreen, type Camera, type Viewport } from "./camera.ts";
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
  /** 글자마다의 폭. 글자 크기를 1로 친 값이다. */
  private readonly letterWidths = new Map<string, number>();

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
      const half = (this.widthOf(context, label.name, size) + GAP.x) / 2;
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

  /** 글자 폭을 더한다. 이름을 통째로 재면 폰에서 1초 넘게 걸린다. */
  private widthOf(context: CanvasRenderingContext2D, name: string, size: number): number {
    let width = 0;
    for (const letter of name) {
      // 한글은 어느 글자나 폭이 같다.
      const sample = letter >= "가" && letter <= "힣" ? "가" : letter;
      let letterWidth = this.letterWidths.get(sample);
      if (letterWidth === undefined) {
        letterWidth = context.measureText(sample).width / size;
        this.letterWidths.set(sample, letterWidth);
      }
      width += letterWidth * size;
    }
    return width;
  }

  /** 글꼴이 바뀌면 폭을 다시 잰다. */
  forgetWidths(): void {
    this.letterWidths.clear();
  }
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
