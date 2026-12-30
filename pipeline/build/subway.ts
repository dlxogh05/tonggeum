import { join } from "node:path";
import { dayTypes, type DayType } from "../../src/network/format.ts";
import { readXlsx } from "../collect/xlsx.ts";
import { readJson } from "../collect/http.ts";
import { linkBoards, type BoardFile } from "./boards.ts";
import { estimateMinutes } from "./busRun.ts";
import { parseClock } from "./clock.ts";
import type { FrequencySchedule, Schedule, Stop, TrainSchedule } from "./schedule.ts";
import { readSeoulTrains } from "./seoulSubway.ts";
import { readTrains, type Train, type TrainRow } from "./trains.ts";

interface Line {
  name: string;
  /** 역사정보 파일의 노선번호. 앞에서부터 찾는다. */
  stations: string[];
}

/** 서울시가 역별 시각표를 따로 공개하는 노선. 운행정보 파일에도 있지만 거기 것은 바뀐 시각을 늦게 따라온다(docs/data.md). */
const SEOUL_LINES: Line[] = [
  { name: "1호선", stations: ["I4101", "I1101", "I4102", "I4401"] },
  { name: "2호선", stations: ["S1102", "S1121", "S1122"] },
  { name: "3호선", stations: ["I1103", "I4106"] },
  { name: "4호선", stations: ["I1104", "I4103", "I4104"] },
  { name: "5호선", stations: ["S1105"] },
  { name: "6호선", stations: ["S1106"] },
  { name: "7호선", stations: ["S1107"] },
  { name: "8호선", stations: ["S1108", "S4108"] },
  { name: "9호선", stations: ["S1109"] }
];

/** 운영사 누리집의 역별 시각표를 옮겨 적은 노선. GTX-A는 역 자리도 역사정보 파일에 없어서 함께 적혀 있다. */
export const BOARD_LINES: Line[] = [
  { name: "신분당선", stations: ["I11D1"] },
  { name: "GTX-A", stations: [] }
];

/** 그 밖의 노선. trains는 운행정보 파일의 노선번호다. */
const LINES: (Line & { trains: string[] })[] = [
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
  // 공항 직통열차는 표를 따로 사야 한다.
  if (row.운행유형 === "직통") return null;
  // 저녁 열차부터 L41G2, L41G3, …으로 노선번호가 하나씩 밀려 있다.
  if (row.노선명 === "김포골드라인") return "L41G1";
  return row.노선번호;
}

/** 원본이 줄여 쓰거나 다르게 쓴 역 이름. "강남구"처럼 앞부분만 자른 것은 stationFinder가 찾는다. */
const ABBREVIATIONS: Record<string, string> = {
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
 * 국가철도공단이 따로 내는 역 좌표를 옮겨 적었다. 동구릉은 270m 어긋나 있어 서울시 역사 좌표를 쓴다.
 */
const MISPLACED: Record<string, { lat: number; lon: number }> = {
  "경의중앙선 양원": { lat: 37.6066, lon: 127.1079 },
  "4호선 이촌": { lat: 37.5223, lon: 126.9747 },
  "5호선 마곡": { lat: 37.5602, lon: 126.8254 },
  "8호선 동구릉": { lat: 37.6111, lon: 127.1379 }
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

const readStationRows = (dir: string) => readXlsx(join(dir, "역사정보.xlsx"));

/** 1~9호선. 역 이름과 자리는 다른 노선처럼 역사정보 파일에서 찾는다. */
export async function buildSeoulSubway(dir: string, stationDir: string): Promise<Schedule> {
  const trains = await readSeoulTrains(dir);
  const stationRows = await readStationRows(stationDir);
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };

  for (const line of SEOUL_LINES) {
    const findStation = stationFinder(line, stationRows);
    schedule.trains.push(...groupTrains(line.name, trains.get(line.name)!, findStation));
    schedule.stops.push(...findStation.all());
  }
  return schedule;
}

export async function buildSubway(dir: string): Promise<Schedule> {
  const rows = (await readXlsx(join(dir, "운행정보.xlsx"))) as unknown as TrainRow[];
  const byLine = Map.groupBy(rows, lineCode);
  const stationRows = await readStationRows(dir);
  const schedule: Schedule = { stops: [], frequencies: [], trains: [] };

  for (const line of BOARD_LINES) {
    const { runs, stations } = await readJson<BoardFile>(join(dir, `${line.name}.json`));
    const findStation = stationFinder(line, stationRows, stations);
    schedule.trains.push(...groupTrains(line.name, linkBoards(runs), findStation));
    schedule.stops.push(...findStation.all());
  }
  for (const line of LINES) {
    const findStation = stationFinder(line, stationRows);
    const lineRows = line.trains.flatMap((code) => byLine.get(code) ?? []);

    if (line.name in PUBLISHED) {
      const longest = lineRows.map((row) => row.운행구간정거장).reduce((a, b) => (b.length > a.length ? b : a));
      const stations = longest.split(",").map((item) => findStation(item.replace(/^\d+-/, "")));
      schedule.frequencies.push(...fromPublished(line.name as keyof typeof PUBLISHED, stations));
    } else {
      const patterns = groupTrains(line.name, readTrains(lineRows), findStation);
      if (line.name === "에버라인") schedule.frequencies.push(...patterns.flatMap(repeatLastTrain));
      else schedule.trains.push(...patterns);
    }
    schedule.stops.push(...findStation.all());
  }
  return schedule;
}

function groupTrains(line: string, trains: Train[], findStation: (name: string) => Stop): TrainSchedule[] {
  const hasSaturday = trains.some((train) => /토|주말/.test(train.day));
  const groups = Map.groupBy(trains, (train) => `${train.day} ${train.stations.join(" ")}`);
  console.log(`${line}: 열차 ${trains.length}편, 서는 역이 다른 것 ${groups.size}가지`);
  return [...groups.values()].flatMap((group) => {
    const stops = group[0].stations.map((name) => findStation(name).id);
    const days = readDays(group[0].day, hasSaturday);
    return splitOvertaking(group).map((lane) => ({
      line,
      kind: "지하철",
      days,
      stops,
      trips: lane.map(({ times }) => times),
      numbers: lane.map(({ number }) => number)
    }));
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
function splitOvertaking(trains: Train[]): Train[][] {
  const lanes: Train[][] = [];
  for (const train of trains.toSorted((a, b) => a.times[0] - b.times[0])) {
    const lane = lanes.find((candidate) => candidate.at(-1)!.times.every((time, i) => time <= train.times[i]));
    if (lane) lane.push(train);
    else lanes.push([train]);
  }
  return lanes;
}

function repeatLastTrain({ trips, numbers, ...pattern }: TrainSchedule): FrequencySchedule[] {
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

function stationFinder(line: Line, rows: Record<string, string>[], spots: BoardFile["stations"] = {}) {
  const stations = new Map<string, Stop>();
  const addAt = (name: string, { lat, lon }: { lat: number; lon: number }) => {
    const station = { id: `${line.name} ${name}`, name: `${name}역`, line: line.name, lat, lon };
    stations.set(name, station);
    return station;
  };
  const add = (row: Record<string, string>) => {
    const name = plainName(row.역사명);
    return addAt(name, MISPLACED[`${line.name} ${name}`] ?? { lat: Number(row.역위도), lon: Number(row.역경도) });
  };
  for (const [name, spot] of Object.entries(spots)) addAt(plainName(name), spot);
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
