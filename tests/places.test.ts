import { describe, expect, it } from "vitest";
import { COORDINATE_SCALE, toDeltas, type PlacesFile } from "../src/network/format.ts";
import { toPlane } from "../src/network/geo.ts";
import { readStops } from "../src/network/network.ts";
import { Gazetteer, shortNameOf } from "../src/places/gazetteer.ts";
import { initialsOf } from "../src/places/hangul.ts";

const STATIONS = [
  { name: "홍대입구역", line: "2호선", lat: 37.5572, lon: 126.9245 },
  { name: "홍대입구역", line: "경의중앙선", lat: 37.5578, lon: 126.9262 },
  { name: "양평역", line: "5호선", lat: 37.5255, lon: 126.8862 },
  { name: "양평역", line: "경의중앙선", lat: 37.4926, lon: 127.4918 },
  { name: "강남역", line: "2호선", lat: 37.4979, lon: 127.0276 }
];
const BUS_STOPS = [
  { name: "강남역12번출구", lat: 37.4972, lon: 127.0288 },
  { name: "홍대입구역.동교동", lat: 37.5561, lon: 126.9229 },
  { name: "신논현역.강남교보타워", lat: 37.5043, lon: 127.0246 }
];

const all = [...STATIONS, ...BUS_STOPS];
const scaled = (degrees: number[]) => toDeltas(degrees.map((value) => Math.round(value * COORDINATE_SCALE)));
const stops = readStops({
  collectedOn: {},
  stationLines: STATIONS.map(({ line }) => line),
  depths: [],
  names: all.map(({ name }) => name),
  district: all.map(() => -1),
  districts: [],
  lat: scaled(all.map(({ lat }) => lat)),
  lon: scaled(all.map(({ lon }) => lon))
});
const places: PlacesFile = {
  areas: [],
  districts: [{ name: "강남구", lat: 37.49, lon: 127.06, district: "" }],
  suburbs: [],
  neighborhoods: [{ name: "역삼동", lat: 37.5, lon: 127.036, district: "강남구" }]
};
const gazetteer = new Gazetteer(stops, places);
const namesOf = (text: string) => gazetteer.search(text, 10).map(({ name }) => name);

describe("이름으로 찾기", () => {
  it("역이 버스 정류장보다 먼저 나온다", () => {
    expect(namesOf("강남")).toEqual(["강남역", "강남구", "강남역12번출구", "신논현역.강남교보타워"]);
  });

  it("초성으로도 찾는다", () => {
    expect(initialsOf("홍대입구")).toBe("ㅎㄷㅇㄱ");
    expect(namesOf("ㅎㄷㅇㄱ")[0]).toBe("홍대입구역");
  });

  it("환승역은 하나로 합치고, 이름만 같은 먼 역은 따로 둔다", () => {
    expect(gazetteer.search("홍대입구역", 1)[0].lines).toEqual(["2호선", "경의중앙선"]);
    expect(namesOf("양평")).toEqual(["양평역", "양평역"]);
  });

  it("띄어쓰기는 따지지 않고, 빈칸만 넣으면 찾지 않는다", () => {
    expect(namesOf(" 강 남 역 ")[0]).toBe("강남역");
    expect(namesOf("  ")).toEqual([]);
  });
});

describe("누른 곳의 이름", () => {
  it("역이 가까우면 정류장보다 역 이름으로 부른다", () => {
    expect(gazetteer.nameOf(toPlane({ lat: 37.4973, lon: 127.0287 }))).toBe("강남역");
    expect(gazetteer.nameOf(toPlane({ lat: 37.505, lon: 127.0246 }))).toBe("신논현역");
  });

  it("둘레에 아무것도 없으면 지어내지 않는다", () => {
    expect(gazetteer.nameOf(toPlane({ lat: 37.7, lon: 127.6 }))).toBe("이름 없는 곳");
  });

  it("버스 정류장은 첫 이름만 쓴다", () => {
    expect(shortNameOf("홍대입구역.동교동")).toBe("홍대입구역");
    expect(shortNameOf("세종로(광화문)")).toBe("세종로");
  });

  it("붙여 적은 정류장 이름은 띄어서 읽는다", () => {
    expect(shortNameOf("지하철2호선강남역")).toBe("지하철 2호선 강남역");
    expect(shortNameOf("동교동삼거리연희동방면")).toBe("동교동삼거리 연희동방면");
    expect(shortNameOf("창동역1번출구(도봉방면)")).toBe("창동역1번출구");
  });
});
