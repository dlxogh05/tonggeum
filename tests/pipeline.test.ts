import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { linkBoards } from "../pipeline/build/boards.ts";
import { traceRun } from "../pipeline/build/busRun.ts";
import { parseClock, parseFirst, parseLast } from "../pipeline/build/clock.ts";
import { assertNotShrunk } from "../pipeline/build/guard.ts";
import { buildGyeonggiBus } from "../pipeline/build/gyeonggiBus.ts";
import { buildIncheonBus } from "../pipeline/build/incheonBus.ts";
import { traceLastRun, type LastTimes } from "../pipeline/build/incomingBus.ts";
import { keepServed } from "../pipeline/build/passThrough.ts";
import { refresh } from "../pipeline/build/refresh.ts";
import type { FrequencySchedule, Schedule } from "../pipeline/build/schedule.ts";
import { observedDay, replaceDay, splitLastRun } from "../pipeline/build/seoulBus.ts";
import { linkTrains } from "../pipeline/build/seoulSubway.ts";
import { readTrains } from "../pipeline/build/trains.ts";
import { readTransfers } from "../pipeline/build/transfers.ts";
import { lateRun, usualEvery } from "../pipeline/build/yearEnd.ts";
import { packDetours, unpackDetours, type LineKind, type TimetableFile } from "../src/network/format.ts";

describe("원본의 시각 읽기", () => {
  it("여러 가지로 적힌 시각을 분으로 바꾼다", () => {
    expect(parseClock("23:41")).toBe(1421);
    expect(parseClock("2341")).toBe(1421);
    expect(parseClock(615)).toBe(375);
    expect(parseClock("24:10:30")).toBe(1450);
    expect(parseClock(":")).toBeNull();
    expect(parseClock(undefined)).toBeNull();
  });

  it("새벽의 막차는 전날에 이어서 센다", () => {
    expect(parseLast("00:30")).toBe(24 * 60 + 30);
    expect(parseLast("23:30")).toBe(23 * 60 + 30);
    expect(parseFirst("04:10")).toBe(250);
  });
});

describe("열차 한 대 읽기", () => {
  it("역마다 적힌 줄을 번호로 모아 시각 순서로 잇고, 급행이 지나치는 역과 빈 차로 가는 열차는 뺀다", () => {
    const at = (TRAIN_NO: string, station: string, ARRIVETIME: string, LEFTTIME: string) => ({
      TRAIN_NO,
      station,
      ARRIVETIME,
      LEFTTIME
    });
    const trains = linkTrains("평일", [
      at("K1182", "구로", "23:19:00", "00:00:00"),
      at("K1182", "도원", "00:00:00", "22:48:30"),
      at("K1182", "동인천", "00:00:00", "22:47:00"),
      at("K1182", "주안", "22:53:00", "22:53:30"),
      at("0229", "주안", "23:58:30", "23:59:00"),
      at("0229", "동인천", "24:06:00", "24:06:30"),
      at("0229", "인천", "24:09:30", "00:00:00"),
      at("5988", "하남검단산", "00:00:00", "24:37:00"),
      at("5988", "상일동", "24:49:00", "00:00:00")
    ]);
    const hour = 60;
    expect(trains).toEqual([
      {
        number: 1182,
        day: "평일",
        stations: ["동인천", "주안", "구로"],
        times: [22 * hour + 47, 22 * hour + 53, 23 * hour + 19]
      },
      {
        number: 229,
        day: "평일",
        stations: ["주안", "동인천", "인천"],
        times: [23 * hour + 59, 24 * hour + 6, 24 * hour + 9]
      }
    ]);
  });

  it("한 줄에 역 하나씩 적힌 급행은 지나치는 역의 도착과 출발이 같다", () => {
    const at = (station: string, arrival: number, departure: number) => ({
      열차번호: "K5002",
      노선번호: "I4108",
      노선명: "경의중앙선",
      운행유형: "급행",
      요일구분: "평일",
      운행구간기점명: "문산",
      운행구간정거장: station,
      정거장도착시각: `${arrival / 1440}`,
      정가장출발시각: `${departure / 1440}`
    });
    const [train] = readTrains([at("문산", 984, 985), at("파주", 989, 989), at("금촌", 994, 994.5), at("서울", 1043, 1043)]);
    expect(train.stations).toEqual(["문산", "금촌", "서울"]);
    expect(train.times).toEqual([985, 994, 1043]);
  });
});

describe("열차번호 없이 역마다 붙은 시각표", () => {
  const up = { day: "평일", end: "다", boards: { 가: "05:30 05:40 24:00(나)", 나: "05:33 05:36 05:43" } };
  const down = { day: "평일", end: "가", boards: { 다: "06:00 06:10", 나: "06:04 06:14" } };

  it("먼저 온 순서대로 이어 열차로 만들고, 도중에 끝나는 막차와 도중에서 떠나는 열차를 안다", () => {
    const trains = linkBoards([up, down]).filter(({ stations }) => stations.at(-1) !== "가");
    expect(trains.map(({ stations, times }) => stations.map((station, i) => `${station}${times[i]}`).join(" ")).sort()).toEqual([
      "가1440 나1443",
      "가330 나333 다337",
      "가340 나343 다347",
      "나336 다340"
    ]);
  });

  it("이어질 열차가 없으면 멈춘다", () => {
    expect(() => linkBoards([{ ...up, boards: { ...up.boards, 나: "05:33 06:20" } }, down])).toThrow("나에");
  });
});

describe("서울교통공사가 잰 환승 시간", () => {
  it("오가는 두 줄을 하나로 묶고, 다르게 적힌 이름을 맞춘다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    // 파일은 EUC-KR이다. "신사역"과 "신분당선"을 그 글자로 적는다.
    const euckr = (text: string) =>
      Buffer.concat([...text].map((letter) => Buffer.from({ 신: "bdc5", 사: "bbe7", 역: "bfaa", 분: "bad0", 당: "b4e7", 선: "bcb1" }[letter] ?? Buffer.from(letter).toString("hex"), "hex")));
    await writeFile(join(dir, "환승소요시간.csv"), euckr("no,a,b,c,d,e\r\n1,3,신사역,신분당선,156,02:13\r\n"));
    expect(await readTransfers(dir, new Set(["3호선 신사", "신분당선 신사"]))).toEqual([{ from: "3호선 신사", to: "신분당선 신사", seconds: 133 }]);
    await expect(readTransfers(dir, new Set(["3호선 신사"]))).rejects.toThrow("신분당선 신사역");
    await rm(dir, { recursive: true });
  });
});

describe("돌아가는 짝", () => {
  it("줄여 적었다가 펼쳐도 짝이 같고, 시간은 1분이 안 되게 늘기만 한다", () => {
    const pairs: [number, number, number][] = [[3, 9, 601], [3, 12, Infinity], [40, 2, 300]];
    expect(unpackDetours(packDetours(pairs))).toEqual([[3, 9, 660], [3, 12, Infinity], [40, 2, 300]]);
  });
});

describe("정류장 시각으로 막차 한 대 되살리기", () => {
  const expected = [0, 3, 6, 9, 12];

  it("빈칸은 사이를 채우고, 엉뚱한 시각은 버린다", () => {
    expect(traceRun([1400, 1403, null, 1409, 1412], expected)).toEqual({ start: 1400, minutes: [0, 3, 6, 9, 12] });
    expect(traceRun([1400, 1403, 1290, 1409, 1412], expected)).toEqual({ start: 1400, minutes: [0, 3, 6, 9, 12] });
  });

  it("어림이 같은 이웃 정류장도 저마다 적힌 시각을 쓴다", () => {
    expect(traceRun([1400, 1405, 1407, 1412], [0, 5, 5, 10])).toEqual({ start: 1400, minutes: [0, 5, 7, 12] });
  });

  it("맞는 시각이 절반도 안 되면 믿지 않는다", () => {
    expect(traceRun([1400, null, null, null, 1412], expected)).toBeNull();
  });
});

describe("서울시가 공개한 경기·인천 버스의 막차", () => {
  const published: LastTimes[string] = [
    ["가", 1400],
    ["지역 자료에 없는 곳", 1290],
    ["나", 1408],
    ["다", null],
    ["라", 1420]
  ];
  const traced = (listed: number) => traceLastRun(published, ["가", "나", "다", "라"], [0, 5, 10, 15], listed);

  it("번호가 같은 정류소끼리 맞춘다", () => {
    expect(traced(1405)).toEqual({ start: 1400, minutes: [0, 8, 14, 20] });
  });

  it("지역 자료의 기점 막차보다 30분 넘게 이르거나 15분 넘게 늦으면 쓰지 않는다", () => {
    expect([1430, 1385].map((listed) => traced(listed)?.start)).toEqual([1400, 1400]);
    expect([1431, 1384].map(traced)).toEqual([null, null]);
  });
});

describe("서지 않고 지나가는 지점", () => {
  const names = ["차고지", "한강대교(가상)", "강남", "기점(미정차)_동춘동차고지", "한강대교(경유)", "차고지"];
  const stops = names.map((name, i) => ({ id: `${i}`, name, lat: 37.5, lon: 127 }));
  const pattern: FrequencySchedule = {
    line: "1",
    kind: "간선",
    days: ["weekday"],
    stops: stops.map(({ id }) => id),
    minutes: [0, 5, 9, 12, 20, 24],
    orders: [1, 2, 3, 4, 5, 6],
    first: 300,
    last: 1400,
    every: 10,
    turn: 3
  };

  it("타고 내릴 수 없게 빼고, 남은 정류장의 시각과 순번은 그대로 둔다", () => {
    expect(keepServed(pattern, stops)).toEqual({
      ...pattern,
      stops: ["0", "2", "5"],
      minutes: [0, 9, 24],
      orders: [1, 3, 6],
      turn: 1
    });
  });

  it("서는 곳이 하나뿐이면 버린다", () => {
    expect(keepServed({ ...pattern, stops: ["0", "1"], minutes: [0, 5], orders: [1, 2] }, stops)).toBeNull();
  });
});

describe("막차가 서지 않는 정류장", () => {
  const run: FrequencySchedule = {
    line: "1",
    kind: "마을",
    days: ["weekday"],
    stops: ["a", "b", "c", "d", "e"],
    minutes: [0, 5, 10, 15, 20],
    orders: [1, 2, 3, 4, 5],
    first: 300,
    last: 1430,
    every: 12
  };
  /** 정류장마다 막차가 run의 막차보다 몇 분 늦은지 */
  const lastTimes = (...slack: number[]) => new Map(slack.map((minutes, i) => [i + 1, run.last + run.minutes[i] + minutes]));

  it("막차가 중간에서 끝나면 거기까지만 싣고, 끝까지 가는 앞차를 따로 싣는다", () => {
    expect(splitLastRun(run, lastTimes(0, 0, 0, -24, -23))).toEqual([
      { ...run, stops: ["a", "b", "c"], minutes: [0, 5, 10], orders: [1, 2, 3], turn: undefined },
      { ...run, last: 1406, turn: undefined }
    ]);
  });

  it("혼자 이른 정류장은 빼기만 한다", () => {
    expect(splitLastRun(run, lastTimes(0, 0, -400, 0, 0)).map(({ stops }) => stops.join(""))).toEqual(["abde"]);
  });

  it("몇 분 차이는 같은 차로 본다", () => {
    expect(splitLastRun(run, lastTimes(0, -5, 3, 0, 0)).map(({ stops, last }) => [stops.join(""), last])).toEqual([["abcde", 1430]]);
  });
});

describe("하루치씩 공개되는 서울 버스의 막차", () => {
  const run = (last: number, days: FrequencySchedule["days"]): FrequencySchedule => ({
    line: "서초18",
    kind: "마을",
    route: "S1",
    days,
    stops: ["사당", "우면"],
    minutes: [0, 20],
    first: 360,
    last,
    every: 12
  });

  it("어제와 그제의 요일이 같을 때만 어느 요일의 시각인지 안다", () => {
    expect(observedDay(new Date("2027-01-07T10:00:00+09:00"))).toBe("weekday");
    // 일요일에는 금요일이나 토요일 것, 월요일에는 토요일이나 일요일 것, 화요일에는 일요일이나 월요일 것이 온다.
    expect(observedDay(new Date("2027-01-10T10:00:00+09:00"))).toBeNull();
    expect(observedDay(new Date("2027-01-11T10:00:00+09:00"))).toBeNull();
    expect(observedDay(new Date("2027-01-12T10:00:00+09:00"))).toBeNull();
    // 일요일과 삼일절이 이어진 다음 날
    expect(observedDay(new Date("2027-03-02T10:00:00+09:00"))).toBe("holiday");
  });

  it("받은 요일만 바꾸고 다른 요일은 지난번 것을 둔다", () => {
    const kept = [run(1300, ["weekday", "saturday", "holiday"])];
    expect(replaceDay(kept, [run(1390, ["weekday"])], "weekday")).toEqual([
      run(1390, ["weekday"]),
      run(1300, ["saturday", "holiday"])
    ]);
    expect(replaceDay(kept, [run(1300, ["holiday"])], "holiday")).toEqual(kept);
  });

  it("처음 보는 노선은 모든 요일에 쓰고, 새 시각을 읽지 못한 노선은 지난번 것을 둔다", () => {
    expect(replaceDay([], [run(1390, ["weekday"])], "weekday")).toEqual([run(1390, ["weekday", "saturday", "holiday"])]);
    expect(replaceDay([run(1300, ["weekday"])], [], "weekday")).toEqual([run(1300, ["weekday"])]);
  });
});

describe("서울시가 막차를 늦춘 기간에 받은 노선 정보", () => {
  const route = (busRouteNm: string, day: string) => ({
    busRouteId: "1",
    busRouteNm,
    routeType: "3",
    term: "18",
    firstBusTm: `${day}042000`,
    lastBusTm: `${day}001000`
  });

  it("심야버스의 배차는 평소 값으로 되돌린다", () => {
    expect(usualEvery(route("N37", "20261228"))).toBe(30);
    expect(usualEvery(route("N37", "20270105"))).toBe(18);
    expect(usualEvery(route("501", "20261228"))).toBe(18);
  });

  const usual: FrequencySchedule = {
    line: "501",
    kind: "간선",
    days: ["weekday", "saturday", "holiday"],
    stops: ["차고지", "강남", "종로", "강남 건너편", "차고지 건너편"],
    orders: [1, 2, 3, 4, 5],
    minutes: [0, 30, 60, 90, 120],
    first: 260,
    last: 1380,
    every: 10,
    turn: 2
  };

  it("늦춘 막차 한 대는 차고지로 돌아가는 방향에만 선다", () => {
    expect(lateRun(route("501", "20261228"), usual)).toMatchObject({
      stops: ["강남 건너편", "차고지 건너편"],
      minutes: [90, 120],
      orders: [4, 5],
      last: 24 * 60 + 10,
      every: 0,
      isLate: true
    });
  });

  it("발표된 노선과 기간이 아니면 막차를 늦추지 않는다", () => {
    expect(lateRun(route("501", "20270105"), usual)).toBeNull();
    expect(lateRun(route("1124", "20261228"), usual)).toBeNull();
  });
});

describe("경기 버스의 요일과 방향", () => {
  /** 칸은 "|", 줄은 "^"로 나뉜 원본 파일 */
  const table = (rows: Record<string, string>[]) => {
    const columns = [...new Set(rows.flatMap(Object.keys))];
    return [columns, ...rows.map((row) => columns.map((column) => row[column] ?? ""))].map((row) => row.join("|")).join("^");
  };

  it("돌아오는 시각이 비었거나 00:00뿐이면, 나갔다가 돌아올 때까지를 한 번의 운행으로 잇는다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    // 막차가 자정 15분 전이라, 00:00을 돌아오는 막차로 읽으면 편도가 15분인 줄 안다.
    const up = { routeTypeCd: "30", upFirstTime: "06:00", upLastTime: "23:45", npeekAlloc: "10" };
    const routes = [
      { ...up, routeId: "1", routeName: "빈칸" },
      { ...up, routeId: "2", routeName: "자정", downFirstTime: "00:00", downLastTime: "00:00" },
      { ...up, routeId: "3", routeName: "따로", downFirstTime: "06:30", downLastTime: "23:50" }
    ];
    const stops = ["상행", "상행", "하행", "하행"].map((upDown, i) => ({
      upDown,
      staOrder: `${i + 1}`,
      stationId: `${i}`,
      stationName: `${i}`,
      x: "127",
      y: `37.${[1, 2, 2, 1][i]}`
    }));
    await writeFile(join(dir, "route.txt"), table(routes));
    await writeFile(
      join(dir, "routestation.txt"),
      table(routes.flatMap(({ routeId }) => stops.map((stop) => ({ ...stop, routeId }))))
    );
    const { frequencies } = await buildGyeonggiBus(dir);
    await rm(dir, { recursive: true });
    expect(frequencies.map(({ line, stops, turn, last }) => ({ line, stops: stops.join(""), turn, last }))).toEqual([
      { line: "빈칸", stops: "0123", turn: 1, last: 23 * 60 + 45 },
      { line: "자정", stops: "0123", turn: 1, last: 23 * 60 + 45 },
      { line: "따로", stops: "01", turn: undefined, last: 23 * 60 + 45 },
      { line: "따로", stops: "23", turn: undefined, last: 23 * 60 + 50 }
    ]);
    expect(frequencies[1].minutes).toEqual(frequencies[0].minutes);
  });

  it("서울시가 막차를 공개한 노선은 그 시각으로 싣고, 다른 요일의 막차도 그만큼 옮긴다. 한 번만 다니면 그 한 대를 옮긴다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    const hours = { upFirstTime: "06:00", upLastTime: "23:00", npeekAlloc: "10" };
    const routes = [
      { ...hours, routeTypeCd: "13", routeId: "1", routeName: "공개", satUpFirstTime: "06:00", satUpLastTime: "22:30", satNpeekAlloc: "10" },
      { ...hours, routeTypeCd: "13", routeId: "2", routeName: "거리" },
      { routeTypeCd: "13", routeId: "3", routeName: "한 번", upFirstTime: "08:00", upLastTime: "08:00" }
    ];
    const stops = [0, 5].map((i) => ({ staOrder: `${i + 1}`, stationId: `${i}`, stationName: `${i}`, x: "127", y: `37.0${i}` }));
    await writeFile(join(dir, "route.txt"), table(routes));
    await writeFile(
      join(dir, "routestation.txt"),
      table(routes.flatMap(({ routeId }) => stops.map((stop) => ({ ...stop, routeId, upDown: "상행" }))))
    );
    const [weekday, saturday, other, single] = (
      await buildGyeonggiBus(dir, {
        1: [
          ["0", 22 * 60 + 50],
          ["5", 23 * 60 + 2]
        ],
        3: [
          ["0", 8 * 60 + 4],
          ["5", 8 * 60 + 16]
        ]
      })
    ).frequencies;
    await rm(dir, { recursive: true });
    expect(weekday).toMatchObject({ days: ["weekday"], last: 22 * 60 + 50, minutes: [0, 12], estimated: "공개" });
    expect(saturday).toMatchObject({ days: ["saturday"], last: 22 * 60 + 20, minutes: [0, 12], estimated: "공개" });
    expect(other).toMatchObject({ line: "거리", last: 23 * 60, estimated: "거리" });
    expect(single).toMatchObject({ line: "한 번", first: 8 * 60 + 4, last: 8 * 60 + 4 });
  });

  it("배차를 모르는 노선은 시각을 아는 첫차와 막차만 싣는다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    const night = { routeTypeCd: "11", upFirstTime: "00:00", upLastTime: "01:00", npeekAlloc: "0" };
    const routes = [
      { ...night, routeId: "1", routeName: "심야" },
      { ...night, routeId: "2", routeName: "막차 모름", upFirstTime: "00:30", upLastTime: "00:00" },
      { ...night, routeId: "3", routeName: "막차 빈칸", upFirstTime: "07:55", upLastTime: "" },
      { ...night, routeId: "4", routeName: "시각 모름", upFirstTime: "" }
    ];
    const stops = [0, 1].map((i) => ({ staOrder: `${i + 1}`, stationId: `${i}`, stationName: `${i}`, x: "127", y: `37.${i}` }));
    await writeFile(join(dir, "route.txt"), table(routes));
    await writeFile(
      join(dir, "routestation.txt"),
      table(routes.flatMap(({ routeId }) => stops.map((stop) => ({ ...stop, routeId, upDown: "상행" }))))
    );
    const { frequencies } = await buildGyeonggiBus(dir);
    await rm(dir, { recursive: true });
    expect(frequencies.map(({ line, first, last, every }) => ({ line, first, last, every }))).toEqual([
      { line: "심야", first: 24 * 60, last: 25 * 60, every: 0 },
      { line: "막차 모름", first: 24 * 60 + 30, last: 24 * 60 + 30, every: 0 },
      { line: "막차 빈칸", first: 7 * 60 + 55, last: 7 * 60 + 55, every: 0 }
    ]);
  });

  it("적힌 막차가 이틀 밤 안 보인 방향은 첫차만 싣는다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    const hours = { routeTypeCd: "13", upFirstTime: "10:40", upLastTime: "22:00", downFirstTime: "11:20", downLastTime: "23:00" };
    const routes = [
      { ...hours, routeId: "229000127", routeName: "93-3" },
      { ...hours, routeId: "1", routeName: "보임" }
    ];
    const stops = ["상행", "상행", "하행", "하행"].map((upDown, i) => ({ upDown, staOrder: `${i + 1}`, stationId: `${i}`, stationName: `${i}`, x: "127", y: `37.${i}` }));
    await writeFile(join(dir, "route.txt"), table(routes));
    await writeFile(join(dir, "routestation.txt"), table(routes.flatMap(({ routeId }) => stops.map((stop) => ({ ...stop, routeId })))));
    const { frequencies } = await buildGyeonggiBus(dir);
    await rm(dir, { recursive: true });
    expect(frequencies.map(({ line, first, last }) => ({ line, first, last }))).toEqual([
      { line: "93-3", first: 10 * 60 + 40, last: 22 * 60 },
      { line: "93-3", first: 11 * 60 + 20, last: 11 * 60 + 20 },
      { line: "보임", first: 10 * 60 + 40, last: 22 * 60 },
      { line: "보임", first: 11 * 60 + 20, last: 23 * 60 }
    ]);
  });

  it("토요일 칸만 빈 마을버스는 토요일에도 일요일 시각으로 다닌다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    const weekday = { routeTypeCd: "30", upFirstTime: "06:00", upLastTime: "23:30", npeekAlloc: "10" };
    const routes = [
      { ...weekday, routeId: "1", routeName: "7", sunUpFirstTime: "06:30", sunUpLastTime: "22:30", sunNpeekAlloc: "20" },
      { ...weekday, routeId: "2", routeName: "출근" }
    ];
    const stops = [0, 1].map((i) => ({ staOrder: `${i + 1}`, stationId: `${i}`, stationName: `${i}`, x: "127", y: `37.${i}` }));
    await writeFile(join(dir, "route.txt"), table(routes));
    await writeFile(
      join(dir, "routestation.txt"),
      table(routes.flatMap(({ routeId }) => stops.map((stop) => ({ ...stop, routeId, upDown: "상행" }))))
    );
    const { frequencies } = await buildGyeonggiBus(dir);
    await rm(dir, { recursive: true });
    expect(frequencies.map(({ line, days, last, every }) => ({ line, days, last, every }))).toEqual([
      { line: "7", days: ["weekday"], last: 23 * 60 + 30, every: 10 },
      { line: "7", days: ["saturday", "holiday"], last: 22 * 60 + 30, every: 20 },
      { line: "출근", days: ["weekday"], last: 23 * 60 + 30, every: 10 }
    ]);
  });
});

describe("인천 버스의 첫차와 막차", () => {
  const build = async (routes: { routeid: string }[], stops: object[], lastTimes?: LastTimes) => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    const save = (path: string, item: object[]) =>
      writeFile(join(dir, path), JSON.stringify({ response: { header: {}, body: { items: { item } } } }));
    await Promise.all(["info", "stops"].map((name) => mkdir(join(dir, name))));
    await save("routes.json", routes);
    for (const route of routes) {
      await save(`info/${route.routeid}.json`, [route]);
      await save(`stops/${route.routeid}.json`, stops);
    }
    const { frequencies } = await buildIncheonBus(dir, lastTimes);
    await rm(dir, { recursive: true });
    return frequencies;
  };

  it("하루에 한 번만 다니거나 막차가 빈칸인 버스는 첫차 한 대뿐이다", async () => {
    const routes = [
      { routeno: "새벽 한 번", startvehicletime: "0440", endvehicletime: "0440", intervaltime: 0 },
      { routeno: "자정 넘어 한 번", startvehicletime: "0040", endvehicletime: 40, intervaltime: 40 },
      { routeno: "막차 빈칸", startvehicletime: "0715", endvehicletime: "0000", intervaltime: 0 },
      { routeno: "자정 막차", startvehicletime: 520, endvehicletime: "0000", intervaltime: 19 }
    ].map((route, i) => ({ ...route, routeid: `${i}`, routetp: "간선버스" }));
    const stops = [1, 2].map((nodeord) => ({ nodeid: `${nodeord}`, nodenm: "", nodeord, gpslati: 37, gpslong: 127 }));
    const frequencies = await build(routes, stops);
    expect(frequencies.map(({ line, first, last }) => [line, first, last])).toEqual([
      ["새벽 한 번", 280, 280],
      ["자정 넘어 한 번", 1480, 1480],
      ["막차 빈칸", 435, 435],
      ["자정 막차", 320, 1440]
    ]);
  });

  it("서울시가 다른 번호로 공개한 막차를 찾아 싣는다", async () => {
    const hours = { startvehicletime: "0500", endvehicletime: "2300", intervaltime: 20 };
    const route = { ...hours, routeid: "ICB365000145", routeno: "1300", routetp: "광역버스" };
    const stops = [1, 2].map((nodeord) => ({ nodeid: `ICB36800009${nodeord}`, nodenm: "", nodeord, gpslati: 37 + nodeord / 20, gpslong: 127 }));
    const [bus] = await build([route], stops, {
      165000145: [
        ["168000091", 23 * 60 - 4],
        ["168000092", 23 * 60 + 8]
      ]
    });
    expect(bus).toMatchObject({ last: 23 * 60 - 4, minutes: [0, 12], estimated: "공개" });
  });
});

describe("새 자료로 바꾸기 전에", () => {
  const withLines = (counts: Partial<Record<LineKind, number>>): TimetableFile => ({
    timetables: [],
    frequencies: [],
    lines: Object.entries(counts).flatMap(([kind, count]) =>
      Array.from({ length: count }, (_, i) => ({ name: `${i}`, kind: kind as LineKind }))
    )
  });

  it("노선 몇 개가 없어지거나 늘어난 것은 넘어간다", () => {
    expect(() => assertNotShrunk(withLines({ 간선: 100, 마을: 50 }), withLines({ 간선: 95, 마을: 60 }))).not.toThrow();
  });

  it("한 종류라도 눈에 띄게 줄면 멈춘다", () => {
    const before = withLines({ 간선: 100, 마을: 50 });
    expect(() => assertNotShrunk(before, withLines({ 간선: 100, 마을: 40 }))).toThrow("마을 노선이 50개에서 40개로");
    expect(() => assertNotShrunk(before, withLines({ 간선: 100 }))).toThrow("마을");
  });
});

describe("받은 것만 새로 고치기", () => {
  it("원본을 받지 못했으면 지난번 시각표와 그때 날짜를 그대로 쓴다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    const rawFile = join(dir, "routes.json");
    const scheduleFile = join(dir, "schedules", "bus.json");
    const schedule: Schedule = {
      stops: [{ id: "1", name: "집앞", lat: 37.5, lon: 127 }],
      frequencies: [],
      trains: []
    };
    const collectedAt = new Date("2026-12-28T22:00:00+09:00");
    await writeFile(rawFile, "");
    await utimes(rawFile, collectedAt, collectedAt);

    const built = await refresh(rawFile, scheduleFile, async () => schedule);
    expect(built).toEqual({ collectedOn: "2026-12-28", ...schedule });

    await rm(rawFile);
    const kept = await refresh(rawFile, scheduleFile, () => Promise.reject(new Error("없는 원본을 읽었다")));
    expect(kept).toEqual(built);
    await rm(dir, { recursive: true });
  });
});
