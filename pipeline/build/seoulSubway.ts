import { DAYS, readSeoulStationCalls, readSeoulStations, type SeoulStationCall } from "../collect/seoulSubway.ts";
import { parseClock } from "./clock.ts";
import type { Train } from "./trains.ts";

interface Call extends SeoulStationCall {
  station: string;
}

/** 시각이 없다는 뜻. 기점과 급행이 지나치는 역에는 도착이, 종점에는 출발이 없다. */
const NONE = "00:00:00";

/** 1~9호선 열차를 노선 이름("4호선")으로 모은다. */
export async function readSeoulTrains(dir: string): Promise<Map<string, Train[]>> {
  const lines = Map.groupBy(await readSeoulStations(dir), ({ LINE_NUM }) => LINE_NUM.replace(/^0/, ""));
  const trains = new Map<string, Train[]>();
  for (const [line, stations] of lines) {
    const days = DAYS.map(async (day) => {
      const calls = stations.map(async ({ STATION_CD, STATION_NM }) =>
        (await readSeoulStationCalls(dir, STATION_CD, day)).map((call) => ({ ...call, station: STATION_NM }))
      );
      return linkTrains(day, (await Promise.all(calls)).flat());
    });
    trains.set(line, (await Promise.all(days)).flat());
  }
  return trains;
}

/** 역마다 적힌 줄을 열차번호로 모아 시각 순서로 잇는다. */
export function linkTrains(day: string, calls: readonly Call[]): Train[] {
  const trains = Map.groupBy(calls, ({ TRAIN_NO }) => TRAIN_NO);
  return [...trains].flatMap(([number, group]) => {
    const stops = group
      .toSorted((a, b) => leavingTime(a).localeCompare(leavingTime(b)))
      .filter(({ ARRIVETIME }, i) => i === 0 || ARRIVETIME !== NONE);
    if (stops.length <= ENDS_ONLY) return [];
    return {
      number: Number(number.replace(/\D/g, "")),
      day,
      stations: stops.map(({ station }) => station),
      times: stops.map((stop) => parseClock(leavingTime(stop))!)
    };
  });
}

/** 떠나는 역과 닿는 역만 적힌 열차(5호선에 70편 있다)는 차고를 오가는 빈 차로 본다. */
const ENDS_ONLY = 2;

/** 역을 떠나는 시각. 종점은 도착 시각이다. */
const leavingTime = ({ ARRIVETIME, LEFTTIME }: Call) => (LEFTTIME === NONE ? ARRIVETIME : LEFTTIME);
