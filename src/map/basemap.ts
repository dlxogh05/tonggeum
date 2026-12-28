import type { BasemapFile } from "../network/format.ts";
import { middleOf, type Camera, type Viewport } from "./camera.ts";
import type { Palette } from "./palette.ts";

/** 불빛 밑에 깔리는 땅과 물, 지하철 노선 */
export class Basemap {
  private readonly sea: Path2D;
  private readonly rivers: Path2D;
  private readonly railways: Path2D;

  constructor({ sea, rivers, railways }: BasemapFile) {
    this.sea = toPath(sea);
    this.rivers = toPath(rivers);
    this.railways = toPath(railways);
  }

  draw(context: CanvasRenderingContext2D, camera: Camera, viewport: Viewport, palette: Palette): void {
    const { center, zoom } = camera;
    const middle = middleOf(viewport);
    context.save();
    context.fillStyle = palette.land;
    context.fillRect(0, 0, viewport.width, viewport.height);
    context.transform(zoom, 0, 0, -zoom, middle.x - center.x * zoom, middle.y + center.y * zoom);
    context.fillStyle = palette.water;
    context.fill(this.sea, "evenodd");
    context.fill(this.rivers, "evenodd");
    context.strokeStyle = palette.railway;
    context.lineWidth = 1.25 / zoom;
    context.lineJoin = "round";
    context.stroke(this.railways);
    context.restore();
  }
}

function toPath(lines: number[][]): Path2D {
  const path = new Path2D();
  for (const [startX, startY, ...steps] of lines) {
    let [x, y] = [startX, startY];
    path.moveTo(x, y);
    for (let i = 0; i < steps.length; i += 2) {
      x += steps[i];
      y += steps[i + 1];
      path.lineTo(x, y);
    }
  }
  return path;
}
