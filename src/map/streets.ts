import { cellOf, tileName } from "../streets/format.ts";
import { loadTile } from "../streets/tiles.ts";
import { middleOf, type Camera, type Viewport } from "./camera.ts";
import type { Palette } from "./palette.ts";
import { StreetLayer, type Box, type View } from "./streetLayer.ts";

/** 이만큼 다가가면 골목과 건물이 나타나기 시작해, 더 다가가면 또렷해진다. */
const SHOWN_ZOOM = { from: 0.3, to: 0.5 };
/** 그려 둔 칸을 이만큼만 남긴다. */
const LIMIT = 30;

/** 큰 지도를 확대하면 보이는 골목과 건물. 화면에 든 칸만 받는다. */
export class Streets {
  private readonly onLoad: () => void;
  /** 칸마다 그릴 것. 자료가 없는 칸은 null */
  private readonly layers = new Map<string, StreetLayer | null>();
  private readonly loading = new Set<string>();

  constructor(onLoad: () => void) {
    this.onLoad = onLoad;
  }

  /** 보이는 정도. 멀리서는 0, 가까이서는 1 */
  static shownAt = (zoom: number) => Math.min(Math.max((zoom - SHOWN_ZOOM.from) / (SHOWN_ZOOM.to - SHOWN_ZOOM.from), 0), 1);

  /** 화면에 든 칸 가운데 아직 없는 것을 받아 온다. */
  load(camera: Camera, viewport: Viewport): void {
    for (const { name, column, row } of cellsIn(camera, viewport)) {
      if (this.layers.has(name) || this.loading.has(name)) continue;
      this.loading.add(name);
      loadTile(column, row)
        .then(
          (tile) => {
            this.layers.set(name, tile && new StreetLayer([tile]));
            this.forget();
            if (tile) this.onLoad();
          },
          // 전파가 약해 못 받은 칸은 지도를 움직일 때 다시 받는다.
          () => {}
        )
        .finally(() => this.loading.delete(name));
    }
  }

  drawGround(context: CanvasRenderingContext2D, camera: Camera, viewport: Viewport, palette: Palette): void {
    const view = viewOf(camera, viewport);
    context.save();
    context.globalAlpha = Streets.shownAt(camera.zoom);
    for (const layer of this.layersIn(camera, viewport)) layer.drawGround(context, view, palette);
    context.restore();
  }

  drawNames(context: CanvasRenderingContext2D, camera: Camera, viewport: Viewport, palette: Palette, taken: Box[]): void {
    const view = viewOf(camera, viewport);
    for (const layer of this.layersIn(camera, viewport)) layer.drawNames(context, view, palette, taken);
  }

  private layersIn(camera: Camera, viewport: Viewport): StreetLayer[] {
    return cellsIn(camera, viewport).flatMap(({ name }) => {
      const layer = this.layers.get(name);
      if (!layer) return [];
      // 방금 쓴 칸을 맨 뒤로 보내, 오래 안 본 것부터 지운다.
      this.layers.delete(name);
      this.layers.set(name, layer);
      return [layer];
    });
  }

  private forget(): void {
    for (const name of this.layers.keys()) {
      if (this.layers.size <= LIMIT) return;
      this.layers.delete(name);
    }
  }
}

const viewOf = ({ center, zoom }: Camera, viewport: Viewport): View => ({
  center,
  middle: middleOf(viewport),
  zoom,
  heading: 0,
  width: viewport.width,
  height: viewport.height
});

function cellsIn({ center, zoom }: Camera, viewport: Viewport) {
  if (zoom <= SHOWN_ZOOM.from) return [];
  const middle = middleOf(viewport);
  const [west, east] = [center.x - middle.x / zoom, center.x + (viewport.width - middle.x) / zoom].map(cellOf);
  const [south, north] = [center.y - (viewport.height - middle.y) / zoom, center.y + middle.y / zoom].map(cellOf);
  const cells = [];
  for (let column = west; column <= east; column++) {
    for (let row = south; row <= north; row++) cells.push({ column, row, name: tileName(column, row) });
  }
  return cells;
}
