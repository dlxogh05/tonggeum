/** WebGL2의 되풀이되는 절차를 모아 둔 작은 도구 */

export interface Program {
  /** 다 만들어졌는지. 기다리지는 않지만, 물을 때마다 그래픽 장치에 다녀오느라 느리다. */
  isReady(): boolean;
  use(): void;
  /** 유니폼을 이름으로 정한다. 수 하나면 float, 배열이면 길이에 맞는 vec */
  set(uniforms: Record<string, number | readonly number[]>): void;
  /** 셰이더의 sampler2D마다 읽을 텍스처를 꽂는다. */
  read(textures: Record<string, WebGLTexture>): void;
}

/**
 * 셰이더를 만들라고 맡겨만 두고 돌아온다. 결과를 바로 확인하면 다 만들 때까지 화면이 멈춘다.
 * attributes는 정점마다 읽을 값의 이름이고, 적은 순서가 그 값의 번호가 된다.
 */
export function createProgram(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  attributes: readonly string[] = []
): Program {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment]
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  attributes.forEach((name, location) => gl.bindAttribLocation(program, location, name));
  gl.linkProgram(program);

  const locations = new Map<string, WebGLUniformLocation | null>();
  const locate = (name: string) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name)!;
  };
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  return {
    isReady() {
      const isDone = !parallel || gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR);
      if (isDone && import.meta.env.DEV) checkLinked(gl, program);
      return isDone;
    },
    use: () => gl.useProgram(program),
    set(uniforms) {
      for (const [name, value] of Object.entries(uniforms)) {
        const values = typeof value === "number" ? [value] : value;
        const uniform = [gl.uniform1fv, gl.uniform2fv, gl.uniform3fv, gl.uniform4fv][values.length - 1];
        uniform.call(gl, locate(name), values as number[]);
      }
    },
    read(textures) {
      Object.entries(textures).forEach(([name, texture], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(locate(name), unit);
      });
    }
  };
}

function checkLinked(gl: WebGL2RenderingContext, program: WebGLProgram): void {
  if (gl.getProgramParameter(program, gl.LINK_STATUS) || gl.isContextLost()) return;
  const logs = gl.getAttachedShaders(program)!.map((shader) => gl.getShaderInfoLog(shader));
  throw new Error(["셰이더를 만들지 못했다", ...logs, gl.getProgramInfoLog(program)].filter(Boolean).join("\n"));
}

/** 그림을 그려 두었다가 다음 단계에서 읽는 텍스처 */
export interface Target {
  texture: WebGLTexture;
  width: number;
  height: number;
  /** 이제부터 여기에 그린다. */
  bind(): void;
  resize(width: number, height: number): void;
}

export function createTarget(gl: WebGL2RenderingContext, format: "float" | "byte"): Target {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  const target: Target = {
    texture,
    width: 0,
    height: 0,
    bind() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.viewport(0, 0, target.width, target.height);
    },
    resize(width, height) {
      if (target.width === width && target.height === height) return;
      target.width = width;
      target.height = height;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      if (format === "float") {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
  };
  return target;
}
