import type { StopCurfews } from "../engine/night.ts";
import type { Point } from "../network/geo.ts";
import type { Stops } from "../network/network.ts";
import { middleOf, type Camera, type Viewport } from "./camera.ts";
import { createProgram, createTarget, type Program, type Target } from "./gl.ts";
import { BLUR, COVER, DEVELOP, LAMP, LAMP_GLOW, SHRINK } from "./lights.glsl.ts";

/** 빛이 번지는 크기. 화면을 이만큼 줄여서 흐린다. */
const NEAR_BLUR = 4;
const FAR_BLUR = 16;

/** 정류장마다의 불빛 */
export interface LightField {
  stops: Stops;
  /** 정류장마다 막차와 심야버스가 끊기는 시각(초) */
  curfews: StopCurfews;
  /** 정류장마다 다니는 노선이 많은 정도, 0~1 */
  traffic: Float32Array;
}

/** 불빛 하나마다 셰이더에 넘기는 값과, 그 값에 든 수의 개수 */
const LAMP_VALUES = { place: 2, traffic: 1, curfew: 2, curfewBefore: 2 };
type LampValue = keyof typeof LAMP_VALUES;

export interface Moment {
  /** 지도에 보이는 시각(초) */
  time: number;
  /** 집이 바뀌면 새 불빛이 집에서부터 퍼진다. 여기까지 퍼졌다. */
  wave: { from: Point; meters: number };
}

/**
 * 정류장 5만여 곳을 밤에 내려다본 불빛처럼 그린다.
 * 빛을 실수 텍스처에 더해서 모으고, 번진 빛을 얹은 뒤, 필름을 현상하듯 밝기를 눌러 화면에 옮긴다.
 */
export class Lights {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: Record<"lamp" | "shrink" | "blur" | "develop", Program>;
  private readonly targets: Record<"lamps" | "near" | "nearSwap" | "far" | "farSwap", Target>;
  private readonly lamps: WebGLVertexArrayObject;
  private readonly screen: WebGLVertexArrayObject;
  private readonly buffers: Record<LampValue, WebGLBuffer>;
  private isCompiled = false;
  private count = 0;
  private curfews: Float32Array | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
    if (!gl) throw new Error("이 브라우저는 WebGL2를 지원하지 않는다");
    this.gl = gl;
    this.programs = {
      lamp: createProgram(gl, LAMP, LAMP_GLOW, Object.keys(LAMP_VALUES)),
      shrink: createProgram(gl, COVER, SHRINK),
      blur: createProgram(gl, COVER, BLUR),
      develop: createProgram(gl, COVER, DEVELOP)
    };
    const canAddFloats = gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float");
    const target = () => createTarget(gl, canAddFloats ? "float" : "byte");
    this.targets = { lamps: target(), near: target(), nearSwap: target(), far: target(), farSwap: target() };

    this.screen = gl.createVertexArray();
    this.lamps = gl.createVertexArray();
    gl.bindVertexArray(this.lamps);
    const buffers = Object.entries(LAMP_VALUES).map(([name, size], location) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
      return [name, buffer];
    });
    this.buffers = Object.fromEntries(buffers);
  }

  /** 셰이더가 다 만들어져서 그릴 수 있는지 */
  get isReady(): boolean {
    this.isCompiled ||= Object.values(this.programs).every((program) => program.isReady());
    return this.isCompiled;
  }

  /** 불빛을 바꾼다. 전에 있던 불빛은 물결이 지나갈 때까지 남아 있는다. */
  change({ stops, curfews, traffic }: LightField): void {
    const next = interleave(curfews.last, curfews.overnight);
    this.upload("place", interleave(stops.x, stops.y));
    this.upload("traffic", traffic);
    this.upload("curfewBefore", this.curfews ?? new Float32Array(next.length));
    this.upload("curfew", next);
    this.curfews = next;
    this.count = stops.count;
  }

  private upload(name: LampValue, values: Float32Array): void {
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffers[name]);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, values, this.gl.STATIC_DRAW);
  }

  draw(camera: Camera, viewport: Viewport, { time, wave }: Moment): void {
    const { gl, programs, targets } = this;
    const { width, height } = gl.canvas;
    const pixelRatio = width / viewport.width;
    const shrunk = (by: number) => [Math.ceil(width / by), Math.ceil(height / by)] as const;
    targets.lamps.resize(width, height);
    targets.near.resize(...shrunk(NEAR_BLUR));
    targets.nearSwap.resize(...shrunk(NEAR_BLUR));
    targets.far.resize(...shrunk(FAR_BLUR));
    targets.farSwap.resize(...shrunk(FAR_BLUR));

    targets.lamps.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.lamps);
    const middle = middleOf(viewport);
    programs.lamp.use();
    programs.lamp.set({
      center: [camera.center.x, camera.center.y],
      middle: [middle.x, middle.y],
      size: [viewport.width, viewport.height],
      zoom: camera.zoom,
      pixelRatio,
      time,
      waveFrom: [wave.from.x, wave.from.y],
      waveMeters: wave.meters
    });
    gl.drawArrays(gl.POINTS, 0, this.count);

    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.screen);
    this.shrink(targets.lamps, targets.near);
    this.blur(targets.near, targets.nearSwap);
    this.shrink(targets.near, targets.far);
    this.blur(targets.far, targets.farSwap);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    programs.develop.use();
    programs.develop.read({ lamps: targets.lamps.texture, near: targets.near.texture, far: targets.far.texture });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private shrink(from: Target, to: Target): void {
    this.paint(this.programs.shrink, from, to, { texel: [1 / from.width, 1 / from.height] });
  }

  private blur(target: Target, swap: Target): void {
    this.paint(this.programs.blur, target, swap, { step: [1 / target.width, 0] });
    this.paint(this.programs.blur, swap, target, { step: [0, 1 / target.height] });
  }

  private paint(program: Program, from: Target, to: Target, uniforms: Parameters<Program["set"]>[0]): void {
    to.bind();
    program.use();
    program.set(uniforms);
    program.read({ image: from.texture });
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }
}

/** 정류장마다 두 값을 나란히 놓는다. */
function interleave(first: ArrayLike<number>, second: ArrayLike<number>): Float32Array {
  const pairs = new Float32Array(first.length * 2);
  for (let i = 0; i < first.length; i++) {
    pairs[i * 2] = first[i];
    pairs[i * 2 + 1] = second[i];
  }
  return pairs;
}
