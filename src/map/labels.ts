import type { Point } from "../network/geo.ts";
import { formatTime } from "../plan/clock.ts";
import { toScreen, type Camera, type Viewport } from "./camera.ts";
import { LetterWidths } from "./letterWidths.ts";
import type { Palette } from "./palette.ts";
import type { Box } from "./streetLayer.ts";

export interface Label {
  name: string;
  place: Point;
  kind: "district" | "area" | "neighborhood" | "station" | "stop";
  /** 이때가 지나면 심야버스로도 집에 갈 수 없다. 알면 그 뒤에 이름을 흐리게 쓴다. */
  until?: number;
  /** 막차를 타려면 나서야 하는 시각. 있으면 이름 아래에 적는다. until도 있어야 한다. */
  leaveBy?: number;
}

/** time에도 집에 갈 수 있는 곳인지. 끊기는 시각을 모르면 켜진 것으로 본다. */
export const isLit = (until: number | undefined, time = 0) => until === undefined || until >= time;

/** 이름 아래에 적을 시각. 막차가 끊긴 뒤에는 심야버스를 타려면 나서야 하는 시각이다. */
function leaveByText({ leaveBy, until }: Label, time: number): string | null {
  if (leaveBy === undefined) return null;
  return leaveBy >= time ? formatTime(leaveBy) : `심야 ${formatTime(until!)}`;
}

/** 이만큼 다가가야 이름이 보인다. */
const MIN_ZOOM: Record<Label["kind"], number> = {
  district: 0,
  area: 0.006,
  neighborhood: 0.075,
  station: 0.1,
  stop: 0.5
};

const SIZE: Record<Label["kind"], number> = { district: 12, area: 13, neighborhood: 12, station: 12, stop: 12 };
/** 이름 아래에 적는 시각의 줄 높이 */
const TIME_LINE = 16;
/** 글자 둘레에 비워 두는 폭. 시각까지 적는 이름은 불빛을 덜 가리게 더 성기게 놓는다. */
const GAP = { x: 22, y: 9 };
const TIMED_GAP = { x: 52, y: 20 };

/** 이름표를 앞에 있는 것부터 놓고, 먼저 놓은 것과 겹치면 건너뛴다. 놓은 자리는 taken에 더한다. */
export class Labels {
  private readonly letterWidths = new LetterWidths();

  draw(
    context: CanvasRenderingContext2D,
    camera: Camera,
    viewport: Viewport,
    palette: Palette,
    { labels, time, taken }: { labels: Iterable<Label>; time: number; taken: Box[] }
  ): void {
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    context.lineWidth = 3.5;
    context.strokeStyle = palette.land;
    // 지도 위에 얹은 판에 가려지는 이름은 적지 않는다. 판 뒤로 비치면 둘 다 읽기 어렵다.
    const [top, bottom] = [viewport.padding.top, viewport.height - viewport.padding.bottom];
    for (const label of labels) {
      if (camera.zoom < MIN_ZOOM[label.kind]) continue;
      const spot = toScreen(camera, viewport, label.place);
      if (spot.x < -40 || spot.x > viewport.width + 40 || spot.y < top || spot.y > bottom) continue;

      const size = SIZE[label.kind];
      const lit = isLit(label.until, time);
      const leaveBy = lit && leaveByText(label, time);
      context.font = `${label.kind === "area" ? 500 : 400} ${size}px ${palette.font}`;
      const width = this.letterWidths.of(context, label.name, size);
      const gap = leaveBy ? TIMED_GAP : GAP;
      const half = (Math.max(width, leaveBy ? this.letterWidths.of(context, leaveBy, size) : 0) + gap.x) / 2;
      const box = {
        left: spot.x - half,
        right: spot.x + half,
        top: spot.y - size / 2 - gap.y,
        bottom: spot.y + size / 2 + gap.y + (leaveBy ? TIME_LINE : 0)
      };
      if (taken.some((other) => overlaps(box, other))) continue;
      taken.push(box);

      context.fillStyle = label.kind === "area" && lit ? palette.ink : palette.dim;
      context.globalAlpha = lit ? 1 : 0.55;
      context.strokeText(label.name, spot.x, spot.y);
      context.fillText(label.name, spot.x, spot.y);
      if (leaveBy) {
        context.fillStyle = label.leaveBy! >= time ? palette.lamp : palette.ember;
        context.strokeText(leaveBy, spot.x, spot.y + TIME_LINE);
        context.fillText(leaveBy, spot.x, spot.y + TIME_LINE);
      }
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
