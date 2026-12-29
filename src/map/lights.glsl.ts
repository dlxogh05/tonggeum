import { AMBER_LEFT, LAMP_LEFT } from "./glow.ts";

/** 정류장 하나. 막차까지 남은 시간에 따라 밝은 전구색에서 호박색, 잿불로 식는다. 심야버스도 끊기면 꺼진다. */
export const LAMP = /* glsl */ `
in vec2 place;
in float traffic;
in vec2 curfew;
in vec2 curfewBefore;

uniform vec2 center;
uniform vec2 middle;
uniform vec2 size;
uniform float zoom;
uniform float pixelRatio;
uniform float time;
uniform vec2 waveFrom;
uniform float waveMeters;

out vec3 glow;

const vec3 LAMP = vec3(1.00, 0.84, 0.62);
const vec3 AMBER = vec3(1.00, 0.52, 0.13);
const vec3 EMBER = vec3(0.90, 0.19, 0.03);
const vec3 ASH = vec3(0.020, 0.021, 0.024);
const float LAMP_LEFT = ${LAMP_LEFT}.0;
const float AMBER_LEFT = ${AMBER_LEFT}.0;

// until은 막차가 끊기는 시각과 심야버스가 끊기는 시각
vec3 glowUntil(vec2 until) {
  float left = until.x - time;
  float heat = clamp(left / LAMP_LEFT, 0.0, 1.0);
  vec3 color = left < AMBER_LEFT
    ? mix(EMBER, AMBER, max(left, 0.0) / AMBER_LEFT)
    : mix(AMBER, LAMP, min((left - AMBER_LEFT) / (LAMP_LEFT - AMBER_LEFT), 1.0));
  vec3 rest = mix(ASH, EMBER * 0.35, smoothstep(-90.0, 90.0, until.y - time));
  return mix(rest, color * (0.45 + 0.55 * heat), smoothstep(-90.0, 90.0, left));
}

void main() {
  float passed = smoothstep(0.0, 6000.0, waveMeters - distance(place, waveFrom));
  // 0이면 수도권 전체, 1이면 골목까지 다가간 정도
  float closeness = clamp(log2(zoom / 0.007) / 6.5, 0.0, 1.0);
  float radius = mix(0.95, 6.5, closeness * closeness) * (0.7 + 0.7 * traffic);
  glow = mix(glowUntil(curfewBefore), glowUntil(curfew), passed) * mix(0.75, 2.4, closeness) * (0.35 + 1.3 * traffic);

  vec2 spot = middle + (place - center) * vec2(zoom, -zoom);
  gl_Position = vec4(spot / size * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  gl_PointSize = (radius * 2.0 + 1.0) * pixelRatio;
}
`;

export const LAMP_GLOW = /* glsl */ `
in vec3 glow;
out vec4 color;

void main() {
  vec2 fromCenter = gl_PointCoord * 2.0 - 1.0;
  color = vec4(glow * exp(-3.2 * dot(fromCenter, fromCenter)), 1.0);
}
`;

/** 화면을 통째로 덮는 삼각형 */
export const COVER = /* glsl */ `
out vec2 at;

void main() {
  at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}
`;

/** 가로세로를 4분의 1로 줄인다. 점이 사라지지 않게 열여섯 칸을 모두 읽는다. */
export const SHRINK = /* glsl */ `
in vec2 at;
uniform sampler2D image;
uniform vec2 texel;
out vec4 color;

void main() {
  color = 0.25 * (
    texture(image, at + texel * vec2(-1.0, -1.0)) + texture(image, at + texel * vec2(1.0, -1.0)) +
    texture(image, at + texel * vec2(-1.0, 1.0)) + texture(image, at + texel * vec2(1.0, 1.0))
  );
}
`;

/** 한 방향으로만 흐린다. 가로와 세로로 두 번 거치면 둥글게 번진다. */
export const BLUR = /* glsl */ `
in vec2 at;
uniform sampler2D image;
uniform vec2 step;
out vec4 color;

void main() {
  color = vec4(0.0);
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float weight = exp(-float(i * i) / 24.0);
    color += weight * texture(image, at + step * float(i));
    total += weight;
  }
  color /= total;
}
`;

/** 모은 빛을 눌러 화면 밝기로 옮긴다. 어두운 곳에 띠가 생기지 않게 아주 옅은 잡티를 섞는다. */
export const DEVELOP = /* glsl */ `
in vec2 at;
uniform sampler2D lamps;
uniform sampler2D near;
uniform sampler2D far;
out vec4 color;

float grain(vec2 spot) {
  return fract(sin(dot(spot, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
}

void main() {
  vec3 light = texture(lamps, at).rgb + 1.1 * texture(near, at).rgb + 1.2 * texture(far, at).rgb;
  vec3 shown = max(1.0 - exp(-light) + grain(gl_FragCoord.xy) / 255.0, 0.0);
  color = vec4(shown, max(shown.r, max(shown.g, shown.b)));
}
`;
