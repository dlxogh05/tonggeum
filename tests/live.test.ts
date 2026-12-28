import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import live from "../api/live.ts";
import type { Journey, Ride } from "../src/engine/journey.ts";
import { lastCallOf, liveQuery, look } from "../src/live/approaching.ts";
import type { LiveBuses, LiveTrains } from "../src/live/live.ts";
import type { Stops } from "../src/network/network.ts";
import { hours } from "../src/plan/clock.ts";

/** 주소에 이 글자가 들어 있으면 이렇게 답하는 공공데이터 */
const answerWith = (answers: Record<string, unknown>) =>
  vi.stubGlobal("fetch", async (url: string) => {
    const [, body] = Object.entries(answers).find(([part]) => url.includes(part)) ?? [];
    if (body === undefined) throw new Error(`물을 줄 몰랐던 주소: ${url}`);
    return Response.json(body);
  });

const ask = async (query: string) => {
  const response = await live.fetch(new Request(`https://example.com/api/live?${query}`));
  return { status: response.status, headers: response.headers, body: await response.json() };
};

const NOW = new Date("2026-12-29T00:20:30+09:00");

describe("실시간 정보를 묻는 서버 함수", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.stubEnv("DATA_GO_KR_KEY", "secret%2Bkey");
    vi.stubEnv("SEOUL_SUBWAY_KEY", "subway-secret");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("서울 버스의 위치에, 도착 시각을 아는 차는 그 시각을 붙인다", async () => {
    const arrival = { mkTm: "2026-12-29 00:20:10.0", vehId1: "11", traTime1: "200", vehId2: "12", traTime2: "900" };
    const bus = { gpsX: "127.03", gpsY: "37.5", isrunyn: "1", islastyn: "0" };
    answerWith({
      getArrInfoByRouteAll: {
        msgHeader: { headerCd: "0" },
        msgBody: { itemList: [{ staOrd: "29" }, { ...arrival, staOrd: "30", arrmsg1: "3분20초후[2번째 전]" }] }
      },
      getBusPosByRtid: {
        msgHeader: { headerCd: "0" },
        msgBody: {
          itemList: [
            { ...bus, vehId: "11", sectOrd: "28" },
            { ...bus, vehId: "12", sectOrd: "20", islastyn: "1" },
            { ...bus, vehId: "13", sectOrd: "12" },
            { ...bus, vehId: "지나감", sectOrd: "30" },
            { ...bus, vehId: "쉬는 중", sectOrd: "25", isrunyn: "0" }
          ]
        }
      }
    });
    const { status, headers, body } = await ask("route=S100100025&stop=30");
    expect(status).toBe(200);
    expect(headers.get("cache-control")).toContain("s-maxage=10");
    const place = { lat: 37.5, lon: 127.03 };
    // 20초 전에 셈한 시각이라 그만큼 뺀다.
    expect(body).toEqual({
      isOver: false,
      buses: [
        { id: "11", order: 28, seconds: 180, isLast: false, ...place },
        { id: "12", order: 20, seconds: 880, isLast: true, ...place },
        { id: "13", order: 12, seconds: null, isLast: false, ...place }
      ]
    });
  });

  it("서울 버스가 운행을 마쳤는지 알려 준다", async () => {
    answerWith({
      getArrInfoByRouteAll: {
        msgHeader: { headerCd: "0" },
        msgBody: { itemList: [{ staOrd: "30", arrmsg1: "운행종료", vehId1: "0", traTime1: "0" }] }
      },
      getBusPosByRtid: { msgHeader: { headerCd: "4" }, msgBody: { itemList: null } }
    });
    expect((await ask("route=S100100025&stop=30")).body).toEqual({ buses: [], isOver: true });
  });

  it("경기 버스는 몇 정류장 전인지로 어디 있는지 안다", async () => {
    const msgHeader = { resultCode: 0 };
    answerWith({
      getBusRouteStationListv2: {
        response: { msgHeader, msgBody: { busRouteStationList: [{ stationSeq: 40, stationId: 201000590 }] } }
      },
      "stationId=201000590": {
        response: {
          msgHeader,
          msgBody: {
            busArrivalItem: { vehId1: 7, locationNo1: 3, predictTimeSec1: 290, vehId2: 8, locationNo2: 9, predictTime2: 14 }
          }
        }
      }
    });
    expect((await ask("route=G200000013&stop=40")).body).toEqual({
      isOver: false,
      buses: [
        { id: "7", order: 37, seconds: 290, isLast: false },
        { id: "8", order: 31, seconds: 840, isLast: false }
      ]
    });
  });

  it("인천 버스는 도착 시각을 가장 비슷한 자리의 차에 붙인다", async () => {
    const reply = (item: unknown) => ({ response: { header: { resultCode: "00" }, body: { items: item && { item } } } });
    const place = { gpslati: 37.45, gpslong: 126.7 };
    answerWith({
      getRouteAcctoThrghSttnList: reply([{ nodeord: 20, nodeid: "ICB1" }]),
      getSttnAcctoSpcifyRouteBusArvlPrearngeInfoList: reply({ arrprevstationcnt: 4, arrtime: 350 }),
      getRouteAcctoBusLcList: reply([
        { vehicleno: "인천1", nodeord: 5, ...place },
        { vehicleno: "인천2", nodeord: 17, ...place }
      ])
    });
    expect((await ask("route=IICB365000012&stop=20")).body.buses).toEqual([
      { id: "인천1", order: 5, seconds: null, lat: 37.45, lon: 126.7, isLast: false },
      { id: "인천2", order: 17, seconds: 350, lat: 37.45, lon: 126.7, isLast: false }
    ]);
  });

  it("지하철은 다음 역과 종착역까지 알려 준다", async () => {
    const train = { subwayId: "1002", btrainSttus: "일반", recptnDt: "2026-12-29 00:20:20", lstcarAt: "0" };
    answerWith({
      "realtimeStationArrival/0/40/%EA%B0%95%EB%82%A8": {
        errorMessage: { code: "INFO-000" },
        realtimeArrivalList: [
          { ...train, btrainNo: "2345", trainLineNm: "성수행 - 역삼방면", bstatnNm: "성수", barvlDt: "130", arvlMsg3: "교대", arvlCd: "99" },
          { ...train, btrainNo: "2347", trainLineNm: "성수행 - 역삼방면", bstatnNm: "성수", barvlDt: "0", arvlMsg3: "신림", arvlCd: "99", lstcarAt: "1" }
        ]
      }
    });
    const towards = { line: "2호선", towards: "역삼", terminal: "성수", isExpress: false };
    expect((await ask(`station=${encodeURIComponent("강남")}`)).body.trains).toEqual([
      { id: "2345", seconds: 120, at: "교대", isLast: false, ...towards },
      { id: "2347", seconds: null, at: "신림", isLast: true, ...towards }
    ]);
  });

  it("잘못 물으면 400, 공공데이터가 답하지 않으면 502로 답하고 인증키는 어디에도 적지 않는다", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    answerWith({});
    for (const query of ["", "route=S1&stop=3", "route=S100100025", "station=../../x"]) {
      expect((await ask(query)).status, query).toBe(400);
    }
    const failed = await ask("route=S100100025&stop=30");
    expect(failed.status).toBe(502);
    expect(failed.headers.get("cache-control")).toBeNull();
    expect(JSON.stringify([failed.body, logged.mock.calls])).not.toMatch(/secret/);
    logged.mockRestore();
  });
});

/** 정류장 0~9를 차례로 지나는 버스를 5에서 타고 9에서 내린다. 동쪽으로 1km마다 하나씩 있다. */
const AT = hours(24);
const ride: Ride = {
  mode: "ride",
  line: { name: "146", kind: "간선", route: "S100100025" },
  towards: 9,
  stops: [5, 6, 7, 8, 9],
  depart: AT + 1200,
  arrive: AT + 1800,
  opensAt: hours(5),
  isLast: true,
  estimated: false,
  approach: [0, 1, 2, 3, 4, 5].map((stop) => ({ stop, order: stop + 1 }))
};
/** 정류장까지 5분 걷는다. */
const journey: Journey = { leave: AT + 780, arrive: AT + 1800, legs: [{ mode: "walk", seconds: 300 }, ride] };
const stops = {
  x: Float64Array.from({ length: 10 }, (_, i) => i * 1000),
  y: new Float64Array(10),
  names: ["서초역", "교대역", "강남역", "역삼역", "선릉역", "삼성역", "종합운동장역", "잠실새내역", "잠실역", "잠실나루역"]
} as unknown as Stops;

const bus = (order: number, seconds: number | null, isLast = false) => ({ id: `${order}`, order, seconds, isLast });
const lookAt = (answer: LiveBuses | LiveTrains, { leave = journey.leave, canLeaveEarlier = true, at = AT } = {}) =>
  look({ ...journey, leave }, stops, answer, at, canLeaveEarlier);

describe("다가오는 차 가운데 내가 탈 차", () => {
  it("걸어가 닿은 뒤에 오는 첫 차를 고르고 가까운 차부터 놓는다", () => {
    const { vehicles, mine } = lookAt({ buses: [bus(1, null), bus(3, 1100), bus(5, 200)] });
    expect(vehicles.map(({ stopsAway }) => stopsAway)).toEqual([1, 3, 5]);
    expect(mine).toMatchObject({ stopsAway: 3, arrival: AT + 1100, place: { x: 2000, y: 0 } });
  });

  it("타는 곳을 지나간 차와 너무 멀리 있는 차는 뺀다", () => {
    const { vehicles } = lookAt({ buses: [bus(7, 60), bus(0, 900)] });
    expect(vehicles.map(({ id }) => id)).toEqual(["7"]);
  });

  it("막차가 예정보다 일찍 오면 마감을 당긴다", () => {
    const early = lookAt({ buses: [bus(4, 600, true)] });
    expect(early.isGone).toBe(false);
    // 10분 뒤에 오는데 5분 걸어야 하고 1분은 남겨 둔다.
    expect(lastCallOf(early, journey.leave, AT)).toBe(AT + 240);
    // 정한 시각에 나서는 길이면 그 차를 탈 수 없다.
    const fixed = lookAt({ buses: [bus(4, 600, true)] }, { canLeaveEarlier: false });
    expect(fixed).toMatchObject({ mine: null, isGone: true });
  });

  it("막차가 늦게 오면 시각표의 마감이 지난 뒤에만 늦춰 준다", () => {
    const late = { buses: [bus(2, 1500, true)] };
    expect(lastCallOf(lookAt(late), journey.leave, AT)).toBe(journey.leave);
    const now = journey.leave + 200;
    const seen = lookAt({ buses: [bus(4, 700, true)] }, { at: now });
    expect(lastCallOf(seen, journey.leave, now)).toBe(now + 700 - 300 - 60);
  });

  it("지금 나서도 못 타는 막차면 끊긴 것으로, 다른 행선지의 막차면 모르는 것으로 본다", () => {
    expect(lookAt({ buses: [bus(5, 100, true)] }).isGone).toBe(true);
    expect(lookAt({ buses: [], isOver: true }).isGone).toBe(true);
    expect(lookAt({ buses: [bus(5, 100)] }).isGone).toBe(false);
    const lookBy = (change: Partial<Ride>, answer: LiveBuses) =>
      look({ ...journey, legs: [journey.legs[0], { ...ride, ...change }] }, stops, answer, AT, true);
    expect(lookBy({ depart: AT + 1900 }, { buses: [bus(5, 100, true)] }).isGone).toBe(false);
    // 아직 첫차도 다니기 전이면 운행이 끝났다는 말을 믿지 않는다.
    expect(lookBy({ opensAt: AT + 1200 }, { buses: [], isOver: true }).isGone).toBe(false);
  });
});

describe("지하철", () => {
  const subway: Ride = { ...ride, line: { name: "2호선", kind: "지하철" }, approach: ride.approach.map(({ stop }) => ({ stop, order: 0 })) };
  const train = { line: "2호선", isExpress: false, isLast: false, seconds: 400, towards: "종합운동장", terminal: "성수" };
  const trains = [
    { ...train, id: "맞음", at: "강남" },
    { ...train, id: "반대", at: "강남", towards: "선릉" },
    { ...train, id: "먼저 끝남", at: "교대", terminal: "잠실새내" },
    { ...train, id: "내릴 역까지", at: "서초", terminal: "잠실나루(종착)" },
    { ...train, id: "다른 노선", at: "강남", line: "신분당선" }
  ];

  it("역 이름으로 묻고, 노선과 방향이 맞고 내릴 역까지 가는 열차만 남긴다", () => {
    expect(liveQuery(subway, stops)).toBe(`station=${encodeURIComponent("삼성")}`);
    const journeyBySubway = { ...journey, legs: [journey.legs[0], subway] };
    const { vehicles } = look(journeyBySubway, stops, { trains }, AT, true);
    expect(vehicles.map(({ id, stopsAway }) => [id, stopsAway])).toEqual([["맞음", 3], ["내릴 역까지", 5]]);
  });

  it("실시간을 알려 주지 않는 노선은 묻지 않는다", () => {
    expect(liveQuery({ ...subway, line: { name: "용인에버라인", kind: "지하철" } }, stops)).toBeNull();
    expect(liveQuery(ride, stops)).toBe("route=S100100025&stop=6");
  });
});
