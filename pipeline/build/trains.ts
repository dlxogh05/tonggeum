import { parseClock } from "./clock.ts";

/** 전체 도시철도 운행정보 파일의 한 줄. "정가장"은 원본의 오타다. */
export interface TrainRow {
  열차번호: string;
  노선번호: string;
  노선명: string;
  운행유형: string;
  운행구간기점명: string;
  요일구분: string;
  운행구간정거장: string;
  정거장도착시각: string;
  정가장출발시각: string;
}

export interface Train {
  number: number;
  /** 원본에 적힌 요일 구분 */
  day: string;
  stations: string[];
  /** 역마다 떠나는 시각(종점은 도착 시각), 분 */
  times: number[];
}

interface Call {
  station: string;
  arrival: number | null;
  departure: number | null;
}

const DAY = 24 * 60;

/** 역에 이보다 오래 서 있는 열차는 없다. 넘으면 출발 칸에 다른 열차 시각이 섞인 것이다. */
const MAX_DWELL = 10;

/** 시각이 뒤죽박죽인 역이 이보다 많으면 그 열차는 버린다. */
const MIN_TRUSTED = 0.75;

/**
 * 운영사마다 적는 방식이 다르다.
 * 코레일은 한 줄에 역 하나, 나머지는 한 줄에 열차 하나를 "001-강남+002-역삼"처럼 이어 적는다.
 */
export function readTrains(rows: readonly TrainRow[]): Train[] {
  const trains = Map.groupBy(rows, (row) => `${row.열차번호} ${row.요일구분}`);
  return [...trains.values()].flatMap((group) => {
    const calls = group.filter((row, i) => i === 0 || i === group.length - 1 || !isPassed(row)).flatMap(readCalls);
    const times = settleTimes(calls);
    if (!times) return [];
    return {
      // 운영사가 앞에 붙인 글자는 뺀다(K1005). 실시간 정보에는 숫자만 나온다.
      number: Number(group[0].열차번호.replace(/\D/g, "")),
      day: group[0].요일구분,
      stations: calls.map((call) => call.station),
      times
    };
  });
}

/** 코레일은 급행이 서지 않고 지나치는 역도 도착과 출발을 같은 시각으로 적어 둔다. */
const isPassed = ({ 운행유형, 정거장도착시각, 정가장출발시각 }: TrainRow) =>
  운행유형 === "급행" && 정거장도착시각 === 정가장출발시각;

function readCalls(row: TrainRow): Call[] {
  const stations = [...row.운행구간정거장.matchAll(/([A-Z]?\d+)-([^+,]+)/g)];
  if (stations.length === 0) {
    return [
      {
        station: row.운행구간정거장,
        arrival: parseDayFraction(row.정거장도착시각),
        departure: parseDayFraction(row.정가장출발시각)
      }
    ];
  }
  const arrivals = readPackedTimes(row.정거장도착시각);
  const departures = readPackedTimes(row.정가장출발시각);
  const calls = stations.map(([, code, station]) => ({
    station,
    arrival: arrivals.get(code) ?? null,
    departure: departures.get(code) ?? null
  }));
  return dropPassed(calls, row.운행구간기점명);
}

/**
 * 서울교통공사 표는 급행이 서지 않는 역을 도착 시각 없이 맨 앞에 몰아 적고, 그만큼 출발 칸이 밀려 있다.
 * 기점과 도착 시각이 있는 역만 남기고, 출발 칸은 기점의 것만 쓴다.
 */
function dropPassed(calls: Call[], origin: string): Call[] {
  const firstArrival = calls.findIndex(({ arrival }) => arrival !== null);
  if (firstArrival < 2) return calls;
  const start = calls.slice(0, firstArrival).filter(({ station }) => station === origin);
  return [
    ...start.map((call) => ({ ...call, departure: calls[0].departure })),
    ...calls.slice(firstArrival).map((call) => ({ ...call, departure: null }))
  ];
}

/** "001-05:30+002-05:33", "001-24:15/002-24:17", "001+06:00+002+06:45" */
function readPackedTimes(text: string): Map<string, number> {
  const times = new Map<string, number>();
  for (const [, code, clock] of text.matchAll(/([A-Z]?\d+)[-+](\d{1,2}:\d{2}(?::\d{2})?)/g)) {
    // 출발역의 도착 칸과 종착역의 출발 칸은 00:00으로 채워져 있다.
    if (clock !== "00:00") times.set(code, parseClock(clock)!);
  }
  return times;
}

/** 엑셀은 시각을 하루의 몇 분의 몇인지로 저장한다. 0.25 = 06:00 */
function parseDayFraction(text: string): number | null {
  return text === "" ? null : Math.floor(Number(text) * DAY + 0.01);
}

function settleTimes(calls: readonly Call[]): number[] | null {
  const times = calls.map(leavingTime).map(continuePastMidnight);
  const trusted = longestNonDecreasing(times);
  if (trusted.length < 2 || trusted.length < calls.length * MIN_TRUSTED) return null;

  // 비었거나 믿을 수 없는 시각은 앞뒤 역 사이를 고르게 나눠 채운다.
  // 종착역 도착 시각을 적지 않는 운영사가 있어서, 끝은 앞의 두 역과 같은 빠르기로 늘린다.
  return calls.map((_, i) => {
    const next = trusted.findIndex((k) => k >= i);
    if (trusted[next] === i) return times[i]!;
    const [left, right] = next < 0 ? trusted.slice(-2) : trusted.slice(Math.max(next - 1, 0)).slice(0, 2);
    return Math.round(times[left]! + ((i - left) / (right - left)) * (times[right]! - times[left]!));
  });
}

function leavingTime({ arrival, departure }: Call): number | null {
  if (arrival === null) return departure;
  const dwell = departure === null ? -1 : departure - arrival;
  return dwell >= 0 && dwell <= MAX_DWELL ? departure : arrival;
}

/** 자정을 넘긴 시각을 24:10으로 적는 운영사도, 0:10으로 적는 운영사도 있다. */
function continuePastMidnight(time: number | null): number | null {
  return time !== null && time < 4 * 60 ? time + DAY : time;
}

function longestNonDecreasing(values: readonly (number | null)[]): number[] {
  const length = values.map((value): number => (value === null ? 0 : 1));
  const previous = values.map(() => -1);
  let best = 0;
  for (let i = 0; i < values.length; i++) {
    if (values[i] === null) continue;
    for (let j = 0; j < i; j++) {
      if (values[j] !== null && values[j]! <= values[i]! && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
    if (length[i] > length[best]) best = i;
  }
  const chain: number[] = [];
  for (let i = best; i >= 0; i = previous[i]) chain.unshift(i);
  return chain;
}
