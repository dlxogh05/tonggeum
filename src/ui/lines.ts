import type { Line, LineKind } from "../network/format.ts";

/** 역 안내판에 쓰는 노선 색 */
const SUBWAY_COLORS: Record<string, string> = {
  "1호선": "#0052a4",
  "2호선": "#00a84d",
  "3호선": "#ef7c1c",
  "4호선": "#00a5de",
  "5호선": "#996cac",
  "6호선": "#cd7c2f",
  "7호선": "#747f00",
  "8호선": "#e6186c",
  "9호선": "#bdb092",
  신분당선: "#d4003b",
  "GTX-A": "#9a6292",
  수인분당선: "#fabe00",
  경의중앙선: "#77c4a3",
  경춘선: "#0c8e72",
  경강선: "#0054a6",
  서해선: "#81a914",
  공항철도: "#0090d2",
  김포골드라인: "#a17800",
  신림선: "#6789ca",
  우이신설선: "#b0ce18",
  의정부경전철: "#fda600",
  에버라인: "#509f22",
  인천1호선: "#7ca8d5",
  인천2호선: "#ed8b00"
};

/** 버스 몸통 색 */
const BUS_COLORS: Record<Exclude<LineKind, "지하철">, string> = {
  간선: "#386de8",
  지선: "#3cc344",
  순환: "#f2b70a",
  광역: "#e8443a",
  일반: "#3cc344",
  마을: "#53b332",
  심야: "#5b57d6"
};

/** 흰 글씨가 잘 안 보이는 밝은 색 */
const LIGHT_COLORS = new Set(["#bdb092", "#fabe00", "#77c4a3", "#b0ce18", "#fda600", "#f2b70a", "#3cc344", "#7ca8d5"]);

export function lineColors({ name, kind }: Line): { background: string; color: string } {
  const background = kind === "지하철" ? SUBWAY_COLORS[name] : BUS_COLORS[kind];
  return { background, color: LIGHT_COLORS.has(background) ? "#101113" : "#ffffff" };
}

/** "인천2호선"처럼 지역이 붙은 이름은 그대로, "2호선"은 숫자만 쓴다. */
export function lineLabel({ name, kind }: Line): string {
  return kind === "지하철" ? name.replace(/^(\d)호선$/, "$1") : name;
}
