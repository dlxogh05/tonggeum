import { join } from "node:path";
import { dayTypes, type DayType } from "../../src/network/format.ts";
import { readXlsx } from "../collect/xlsx.ts";
import { estimateMinutes } from "./busRun.ts";
import { parseClock } from "./clock.ts";
import type { FrequencySchedule, Schedule, Stop, TrainSchedule } from "./schedule.ts";
import { readTrains, type Train, type TrainRow } from "./trains.ts";

interface LineSource {
  name: string;
  /** 운행정보 파일의 노선번호. 뒤의 것은 앞에 없는 열차만 보탠다. */
  trains: string[];
  /** 역사정보 파일의 노선번호. 앞에서부터 찾는다. */
  stations: string[];
}

const LINES: LineSource[] = [
  { name: "1호선", trains: ["S1101", "I1101", "I4101"], stations: ["I4101", "I1101", "I4102", "I4401"] },
  { name: "2호선", trains: ["S1102"], stations: ["S1102", "S1121", "S1122"] },
  { name: "3호선", trains: ["S1103"], stations: ["I1103", "I4106"] },
  { name: "4호선", trains: ["S1104"], stations: ["I1104", "I4103", "I4104"] },
  { name: "5호선", trains: ["S1105"], stations: ["S1105"] },
  { name: "6호선", trains: ["S1106"], stations: ["S1106"] },
  { name: "7호선", trains: ["S1107"], stations: ["S1107"] },
  { name: "8호선", trains: ["S1108"], stations: ["S1108", "S4108"] },
  { name: "9호선", trains: ["S1109"], stations: ["S1109"] },
  { name: "신분당선", trains: ["I11D1"], stations: ["I11D1"] },
  { name: "수인분당선", trains: ["I28K1"], stations: ["I4105", "I28K1"] },
  { name: "경의중앙선", trains: ["I4108"], stations: ["I4108", "I4102"] },
  { name: "경춘선", trains: ["I41K2"], stations: ["I41K2", "I4108"] },
  { name: "경강선", trains: ["I41K5"], stations: ["I41K5"] },
  { name: "서해선", trains: ["I41WS"], stations: ["I41WS"] },
  { name: "공항철도", trains: ["I28A1"], stations: ["I28A1"] },
  { name: "김포골드라인", trains: ["L41G1"], stations: ["L41G1"] },
  { name: "신림선", trains: ["L11SL"], stations: ["L11SL"] },
  { name: "우이신설선", trains: ["L11UI"], stations: ["L11UI"] },
  { name: "의정부경전철", trains: ["L41U1"], stations: ["L41U1"] },
  { name: "에버라인", trains: ["L41E1"], stations: ["L41E1"] },
  { name: "인천1호선", trains: ["S2801"], stations: ["S2801"] },
  { name: "인천2호선", trains: ["S2802"], stations: ["S2802"] }
];

function lineCode(row: TrainRow): string | null {
  // 부천·인천 구간만 따로 적은 7호선 표. 서울교통공사 표에 같은 열차가 끝까지 들어 있다.
  if (row.노선명 === "수도권 도시철도 7호선") return null;
  // 공항 직통열차는 표를 따로 사야 한다.
  if (row.운행유형 === "직통") return null;
  // 경부선 표에 대구권 광역철도가 섞여 있다.
  if (/^(구미|경산|동대구)$/.test(row.운행구간기점명)) return null;
  // 1호선 표에 있는 역이 아닌 신호 지점
  if (/^(마전|시흥연)$/.test(row.운행구간정거장)) return null;
  // 저녁 열차부터 L41G2, L41G3, …으로 노선번호가 하나씩 밀려 있다.
  if (row.노선명 === "김포골드라인") return "L41G1";
  return row.노선번호;
}

/** 운행정보 파일이 줄여 쓴 역 이름. "강남구"처럼 앞부분만 자른 것은 stationFinder가 찾는다. */
const ABBREVIATIONS: Record<string, string> = {
  지하서: "서울",
  "1지청": "청량리",
  "1종로": "종로3가",
  "1동대": "동대문",
  동두중: "동두천중앙",
  평지제: "평택지제",
  쌍용나: "쌍용",
  신길온: "능길",
  신길온천: "능길",
  신수원: "수원",
  신인천: "인천",
  로데오: "압구정로데오",
  디엠시: "디지털미디어시티",
  "1양원": "양원",
  "1양정": "양정",
  항공대: "한국항공대",
  신판교: "판교",
  신이매: "이매",
  경광주: "경기광주",
  도예촌: "신둔도예촌",
  세종릉: "세종대왕릉",
  신김포: "김포공항",
  신소사: "소사",
  신신천: "신천",
  신신현: "신현",
  신초지: "초지",
  시흥청: "시흥시청",
  센럴파크: "센트럴파크"
};

/**
 * 역사정보 파일에 다른 역의 좌표가 적힌 역. 양원은 경북 봉화의 양원역, 이촌은 신용산역, 마곡은 발산역 자리로 되어 있다.
 * 국가철도공단이 따로 내는 역 좌표를 옮겨 적었다.
 */
const MISPLACED: Record<string, { lat: number; lon: number }> = {
  "경의중앙선 양원": { lat: 37.6066, lon: 127.1079 },
  "4호선 이촌": { lat: 37.5223, lon: 126.9747 },
  "5호선 마곡": { lat: 37.5602, lon: 126.8254 }
};

/**
 * 운행정보 파일에 시각 대신 "운행시격 3~10분"만 적힌 노선.
 * 운영사 누리집의 첫차·막차와 운행시간을 옮겨 적었다.
 */
const PUBLISHED = {
  // https://www.ictr.or.kr/main/railway/guidance/timetable2_se.jsp (2026-12-28 확인)
  인천2호선: { first: "05:30", last: "24:12", every: 8, minutes: 53 }
};

/** 에버라인은 막차에만 역별 시각이 있고 그 앞은 "5:30 ~ 7:00 운행간격 10분"처럼 적혀 있다. 가장 뜸할 때가 10분이다. */
const EVERLINE = { first: 5.5 * 60, every: 10 };

export async function buildSubway(dir: string): Promise<Schedule> {
  const rows = (await readXlsx(join(dir, "운행정보.xlsx"))) as unknown as TrainRow[];
  const byLine = Map.groupBy(rows, lineCode);
  const stationRows = await readXlsx(join(dir, "역사정보.xlsx"));
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };

  for (const line of LINES) {
    const findStation = stationFinder(line, stationRows);
    const lineRows = line.trains.flatMap((code) => byLine.get(code) ?? []);
    const stopIds = (names: string[]) => names.map((name) => findStation(name).id);

    if (line.name in PUBLISHED) {
      const longest = lineRows.map((row) => row.운행구간정거장).reduce((a, b) => (b.length > a.length ? b : a));
      const stations = longest.split(",").map((item) => findStation(item.replace(/^\d+-/, "")));
      schedule.frequencies.push(...fromPublished(line.name as keyof typeof PUBLISHED, stations));
    } else {
      const trains = mergeOperators(line.trains.map((code) => readTrains(byLine.get(code) ?? [])));
      const patterns = groupTrains(line.name, trains, stopIds);
      if (line.name === "에버라인") schedule.frequencies.push(...patterns.flatMap(repeatLastTrain));
      else schedule.trains.push(...patterns);
      console.log(`${line.name}: 열차 ${trains.length}편, 운행 ${patterns.length}개`);
    }
    schedule.stops.push(...findStation.all());
  }
  return schedule;
}

/** 두 운영사가 나눠 맡은 노선은 같은 열차가 양쪽 표에 있다. 번호로 겹치는 것을 뺀다(K101 = 101). */
function mergeOperators([own, ...others]: Train[][]): Train[] {
  const key = (train: Train) => train.number.replace(/^[A-Z]*0*/, "");
  const known = new Set(own.map(key));
  return [...own, ...others.flat().filter((train) => !known.has(key(train)))];
}

function groupTrains(line: string, trains: Train[], stopIds: (names: string[]) => string[]): TrainSchedule[] {
  const hasSaturday = trains.some((train) => /토|주말/.test(train.day));
  const groups = Map.groupBy(trains, (train) => `${train.day} ${train.stations.join(" ")}`);
  return [...groups.values()].flatMap((group) => {
    const stops = stopIds(group[0].stations);
    const days = readDays(group[0].day, hasSaturday);
    return splitOvertaking(group.map((train) => train.times)).map((trips) => ({ line, kind: "지하철", days, stops, trips }));
  });
}

/** 토요일 표가 따로 없는 노선은 "휴일" 표로 토요일에도 다닌다. */
function readDays(label: string, hasSaturday: boolean): DayType[] {
  if (label === "평일") return ["weekday"];
  const saturday = /토|주말/.test(label) || !hasSaturday;
  const holiday = /일요일|휴일|주말/.test(label);
  return dayTypes.filter((day) => (day === "saturday" && saturday) || (day === "holiday" && holiday));
}

/** 엔진은 같은 묶음 안에서 먼저 떠난 열차가 먼저 도착한다고 본다. 추월하는 급행은 묶음을 나눈다. */
function splitOvertaking(trips: number[][]): number[][][] {
  const lanes: number[][][] = [];
  for (const trip of trips.toSorted((a, b) => a[0] - b[0])) {
    const lane = lanes.find((candidate) => candidate.at(-1)!.every((time, i) => time <= trip[i]));
    if (lane) lane.push(trip);
    else lanes.push([trip]);
  }
  return lanes;
}

function repeatLastTrain({ trips, ...pattern }: TrainSchedule): FrequencySchedule[] {
  const last = trips.at(-1)!;
  if (last[0] < 23 * 60) return [];
  return [
    {
      ...pattern,
      minutes: last.map((time) => time - last[0]),
      last: last[0],
      ...EVERLINE
    }
  ];
}

function fromPublished(line: keyof typeof PUBLISHED, stations: Stop[]): FrequencySchedule[] {
  const { first, last, every, minutes } = PUBLISHED[line];
  return [stations, stations.toReversed()].map((ordered) => {
    const guess = estimateMinutes(ordered);
    return {
      line,
      kind: "지하철",
      days: dayTypes,
      stops: ordered.map((station) => station.id),
      minutes: guess.map((minute) => Math.round((minute / guess.at(-1)!) * minutes)),
      first: parseClock(first)!,
      last: parseClock(last)!,
      every
    };
  });
}

const plainName = (name: string) => name.replace(/\(.*?\)/g, "").replace(/[\s·.]/g, "").replace(/역$/, "");

function stationFinder(line: LineSource, rows: Record<string, string>[]) {
  const stations = new Map<string, Stop>();
  const add = (row: Record<string, string>) => {
    const name = plainName(row.역사명);
    const id = `${line.name} ${name}`;
    const spot = MISPLACED[id] ?? { lat: Number(row.역위도), lon: Number(row.역경도) };
    const station = { id, name: `${name}역`, line: line.name, ...spot };
    stations.set(name, station);
    return station;
  };
  for (const code of line.stations) {
    for (const row of rows) {
      if (row.노선번호 === code && !stations.has(plainName(row.역사명))) add(row);
    }
  }

  const find = (raw: string): Stop => {
    const name = ABBREVIATIONS[raw] ?? plainName(raw);
    const exact = stations.get(name);
    if (exact) return exact;
    const candidates = [...stations.keys()].filter((full) => full.startsWith(name));
    if (candidates.length === 1) return stations.get(candidates[0])!;
    // 환승역은 한 노선 앞으로만 적혀 있기도 하다(까치산역은 5호선에만 있다).
    const shared = rows.find((row) => plainName(row.역사명) === name && inCapitalArea(row));
    if (shared) return add(shared);
    throw new Error(`${line.name}에서 "${raw}"역을 찾지 못함 (후보: ${candidates.join(", ") || "없음"})`);
  };
  return Object.assign(find, { all: () => [...stations.values()] });
}

/** 전국 파일이라 부산·대구에도 이름이 같은 역이 있다. */
const inCapitalArea = (row: Record<string, string>) => Number(row.역위도) > 36.6 && Number(row.역경도) < 128;
