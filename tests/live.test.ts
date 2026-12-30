import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Journey, Ride } from "../src/engine/journey.ts";
import type { Train } from "../src/engine/trains.ts";
import { lastCallOf, liveQuery, look } from "../src/live/approaching.ts";
import type { LiveBuses, LiveTrain, LiveTrains } from "../src/live/live.ts";
import { isSameStation, liveNameOf } from "../src/live/stations.ts";
import type { Fleet } from "../src/map/fleets.ts";
import type { Stops } from "../src/network/network.ts";
import { hours } from "../src/plan/clock.ts";

/** 주소에 이 글자가 들어 있으면 이렇게 답하는 공공데이터 */
const answerWith = (answers: Record<string, unknown>) =>
  vi.stubGlobal("fetch", async (url: string) => {
    const [, body] = Object.entries(answers).find(([part]) => url.includes(part)) ?? [];
    if (body === undefined) throw new Error(`물을 줄 몰랐던 주소: ${url}`);
    return Response.json(body);
  });

/** 받은 답을 나눠 쓰므로 시험마다 새로 띄운다. */
let live: typeof import("../api/live.ts").default;

const ask = async (query: string) => {
  const response = await live.fetch(new Request(`https://example.com/api/live?${query}`));
  return { status: response.status, headers: response.headers, body: await response.json() };
};

const NOW = new Date("2026-12-29T00:20:30+09:00");

describe("실시간 정보를 묻는 서버 함수", () => {
  beforeEach(async () => {
    vi.resetModules();
    live = (await import("../api/live.ts")).default;
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.stubEnv("DATA_GO_KR_KEY", "secret%2Bkey");
    vi.stubEnv("SEOUL_SUBWAY_KEY", "subway-secret");
    vi.stubEnv("SEOUL_SIGNAL_KEY", "signal-secret");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("서울 버스의 위치에, 도착 시각을 아는 차는 그 시각을 붙인다", async () => {
    const arrival = { mkTm: "2026-12-29 00:20:10.0", vehId1: "11", traTime1: "200", vehId2: "12", traTime2: "900" };
    const bus = { gpsX: "127.03", gpsY: "37.5", isrunyn: "1", islastyn: "0", dataTm: "20261229002018" };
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
            { ...bus, vehId: "쉬는 중", sectOrd: "25", isrunyn: "0" },
            { ...bus, vehId: "운행을 마침", sectOrd: "26", islastyn: "1", dataTm: "20261229000918" }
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

  it("서울 버스가 회차 지점을 돌기 전이면, 한 바퀴를 더 도는 시간이 적혀 있어 언제 올지 모르는 것으로 본다", async () => {
    const row = (staOrd: string, traTime1: string, arrmsg1: string) => ({ staOrd, vehId1: "11", traTime1, arrmsg1, vehId2: "0", traTime2: "0", arrmsg2: arrmsg1 });
    answerWith({
      getArrInfoByRouteAll: {
        msgHeader: { headerCd: "0" },
        msgBody: { itemList: [row("30", "4390", "회차대기"), row("31", "4450", "회차대기"), row("32", "60", "1분후"), row("33", "150", "2분30초후")] }
      },
      getBusPosByRtid: {
        msgHeader: { headerCd: "0" },
        msgBody: { itemList: [{ vehId: "11", sectOrd: "28", gpsX: "127.03", gpsY: "37.5", isrunyn: "1", islastyn: "1", dataTm: "20261229002018" }] }
      }
    });
    const { body } = await ask("route=S100100025&stop=30&to=33");
    expect(body.buses).toMatchObject([{ id: "11", order: 28, seconds: null, isLast: true }]);
    // 세 구간 가운데 하나는 앞뒤의 셈이 달라 모르는 것으로 친다.
    expect(body.aboard).toBeNull();
  });

  it("서울 버스는 내리는 곳까지 지금 얼마나 걸리는지 이웃한 정류장의 도착 시각으로 셈한다", async () => {
    const at = (staOrd: number, [vehId1, traTime1]: [string, number], [vehId2, traTime2]: [string, number] = ["0", 0]) => ({
      staOrd: `${staOrd}`, vehId1, traTime1: `${traTime1}`, vehId2, traTime2: `${traTime2}`
    });
    const answerRows = (itemList: unknown[]) =>
      answerWith({
        getArrInfoByRouteAll: { msgHeader: { headerCd: "0" }, msgBody: { itemList } },
        getBusPosByRtid: { msgHeader: { headerCd: "4" }, msgBody: { itemList: null } }
      });
    // 31을 지난 앞차가 있어 31에서는 뒤차만, 32부터는 둘 다 보인다.
    answerRows([at(30, ["뒤", 60]), at(31, ["뒤", 150]), at(32, ["앞", 20], ["뒤", 270]), at(33, ["앞", 110], ["뒤", 360])]);
    expect((await ask("route=S100100025&stop=30&to=33")).body.aboard).toBe(90 + 120 + 90);
    // 다섯 구간 가운데 셋을 모르면 답하지 않는다.
    answerRows([at(30, ["뒤", 60]), at(31, ["뒤", 150]), at(32, ["뒤", 270]), at(33, ["0", 0]), at(34, ["0", 0])]);
    expect((await ask("route=S100100025&stop=30&to=35")).body.aboard).toBeNull();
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

  const trainsAt = async (station: string, realtimeArrivalList: object[]) => {
    const rows = realtimeArrivalList.map((train) => ({ ...train, statnNm: station }));
    const elsewhere = { ...rows[0], statnNm: "다른 역", btrainNo: "9999" };
    answerWith({ "Arrival/ALL": { errorMessage: { code: "INFO-000" }, realtimeArrivalList: [elsewhere, ...rows] } });
    return (await ask(`station=${encodeURIComponent(station)}`)).body.trains;
  };

  it("지하철은 시각표에 적힌 번호와 지금 있는 역을 알려 준다", async () => {
    const to = { trainLineNm: "성수행 - 역삼방면", bstatnNm: "성수" };
    const train = { subwayId: "1002", btrainSttus: "일반", recptnDt: "2026-12-29 00:20:20", arvlCd: "99", ...to };
    const answer = { line: "2호선", towards: "역삼", terminal: "성수", isExpress: false };
    expect(
      await trainsAt("강남", [
        { ...train, btrainNo: "2345", arvlMsg3: "교대" },
        { ...train, btrainNo: "3017", arvlMsg3: "신림", recptnDt: "2026-12-29 00:19:30" },
        { ...train, btrainNo: "2343", arvlMsg3: "강남", arvlCd: "2" }
      ])
    ).toEqual([
      { id: "2호선 3017", number: 2017, at: "신림", ago: 60, ...answer },
      { id: "2호선 2345", number: 2345, at: "교대", ago: 10, ...answer }
    ]);
  });

  it("2호선은 첫 숫자를 바꿔 알려 온 번호를 시각표의 번호로 되돌리고, 지선은 그대로 둔다", async () => {
    const train = { subwayId: "1002", btrainSttus: "일반", trainLineNm: "성수행 - 문래방면", bstatnNm: "성수", arvlCd: "99" };
    const sent = { ...train, arvlMsg3: "대림", recptnDt: "2026-12-29 00:20:20" };
    const trains: { number: number }[] = await trainsAt("신도림", ["3017", "8512", "5502"].map((btrainNo) => ({ ...sent, btrainNo })));
    expect(trains.map(({ number }) => number)).toEqual([2017, 2512, 5502]);
  });

  it("두 번 알려 온 열차는 새로 적은 것만 남기고, 신분당선은 번호와 때를 믿지 않는다", async () => {
    const train = { btrainSttus: "급행", trainLineNm: "동두천행 - 제기동방면 (급행)", bstatnNm: "동두천", arvlCd: "99" };
    const trains = await trainsAt("남한산성입구(성남법원,검찰청)", [
      { ...train, subwayId: "1001", btrainNo: "0802", arvlMsg3: "동묘앞", recptnDt: "2026-12-29 00:20:20" },
      { ...train, subwayId: "1001", btrainNo: "0802", arvlMsg3: "동대문", recptnDt: "2026-12-29 00:19:50" },
      { ...train, subwayId: "1077", btrainNo: "13", arvlMsg3: "판교", recptnDt: "2026-12-29 00:26:50" }
    ]);
    expect(trains).toMatchObject([
      { number: 802, at: "동묘앞", ago: 10, towards: "제기동", isExpress: true },
      { number: null, at: "판교", ago: null }
    ]);
  });

  it("지하철은 모든 역을 한 번에 받아 20초 동안 나눠 쓰고, 그러지 못하면 한 역만 묻는다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const asked: string[] = [];
    let code = "INFO-200";
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url.includes("/ALL") ? "모두" : "한 역");
      return Response.json({ code: url.includes("/ALL") ? code : "INFO-200" });
    });
    for (const station of ["강남", "역삼", "선릉"]) await ask(`station=${station}`);
    expect(asked).toEqual(["모두"]);
    vi.setSystemTime(NOW.getTime() + 20_000);
    code = "ERROR-500";
    expect((await ask("station=강남")).status).toBe(200);
    expect(asked).toEqual(["모두", "모두", "한 역"]);
  });

  it("오는 열차가 없는 것과 묻지 못한 것을 가른다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answerWith({ Arrival: { status: 500, code: "INFO-200" } });
    expect(await ask("station=강남")).toMatchObject({ status: 200, body: { trains: [] } });
    vi.setSystemTime(NOW.getTime() + 20_000);
    answerWith({ Arrival: { status: 500, code: "ERROR-404" } });
    expect((await ask("station=강남")).status).toBe(502);
  });

  it("보행 신호는 알려 온 뒤로 지난 시간을 빼고, 언제 바뀔지 모르는 것과 오래된 것은 뺀다. 초록불 끝의 짧은 빨간불은 바뀌는 때로 본다", async () => {
    const [stop, walk, blink] = ["stop-And-Remain", "protected-Movement-Allowed", "permissive-Movement-Allowed"];
    const states = {
      ...{ ntPdsgRmdrCs: 284, ntPdsgStatNm: walk, etPdsgRmdrCs: 640, etPdsgStatNm: stop, stPdsgRmdrCs: 94, stPdsgStatNm: blink },
      ...{ wtPdsgRmdrCs: 36001, wtPdsgStatNm: stop, nePdsgRmdrCs: 16, nePdsgStatNm: stop, sePdsgRmdrCs: 30, sePdsgStatNm: walk },
      ...{ swPdsgRmdrCs: null, swPdsgStatNm: null, nwStsgRmdrCs: 200, nwStsgStatNm: walk }
    };
    answerWith({
      "itstId=20386": [{ trsmUtcTime: NOW.getTime() - 4000, ...states }],
      "itstId=2899": [{ trsmUtcTime: NOW.getTime() - 40_000, ...states }],
      "itstId=99999": []
    });
    const { status, body } = await ask("crossroad=20386");
    expect(status).toBe(200);
    expect(body.signals).toEqual({
      ...{ nt: { isGreen: true, seconds: 24 }, et: { isGreen: false, seconds: 60 }, st: { isGreen: true, seconds: 5 } },
      ...{ ne: { isGreen: false, seconds: 0 }, se: { isGreen: true, seconds: 0 } }
    });
    for (const crossroad of ["2899", "99999"]) expect((await ask(`crossroad=${crossroad}`)).body.signals).toEqual({});
  });

  it("잘못 물으면 400, 공공데이터가 답하지 않으면 502로 답하고 인증키는 어디에도 적지 않는다", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    answerWith({});
    for (const query of ["", "route=S1&stop=3", "route=S100100025", "station=../../x", "crossroad=서울"]) {
      expect((await ask(query)).status, query).toBe(400);
    }
    for (const query of ["route=S100100025&stop=30", "crossroad=20386"]) {
      const failed = await ask(query);
      expect(failed.status).toBe(502);
      expect(failed.headers.get("cache-control")).toBeNull();
      expect(JSON.stringify([failed.body, logged.mock.calls])).not.toMatch(/secret/);
    }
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
  aboard: 600,
  opensAt: hours(5),
  isLast: true,
  estimated: false,
  slack: 0,
  approach: [0, 1, 2, 3, 4, 5].map((stop) => ({ stop, order: stop + 1 })),
  alightOrder: 10,
  trains: []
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
    expect(vehicles.map(({ ahead }) => ahead.length)).toEqual([1, 3, 5]);
    expect(mine).toMatchObject({ ahead: [3, 4, 5], arrival: AT + 1100, rideTime: 600, place: { x: 2000, y: 0 } });
  });

  it("길이 막히면 늦게 내리는 것으로 보고, 뚫려 있어도 막차는 시각표대로 내리는 것으로 본다", () => {
    const rideTimeOf = (aboard: number, canLeaveEarlier: boolean) =>
      lookAt({ buses: [bus(3, 1100)], aboard }, { canLeaveEarlier }).mine?.rideTime;
    expect([rideTimeOf(900, true), rideTimeOf(900, false)]).toEqual([900, 900]);
    expect([rideTimeOf(500, true), rideTimeOf(500, false)]).toEqual([600, 500]);
    // 말이 안 되는 답은 버린다.
    expect([rideTimeOf(100, false), rideTimeOf(6000, false)]).toEqual([600, 600]);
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
  /** 0에서 떠나 2분마다 한 역씩 지나 5에 due에 오는 열차 */
  const run = (number: number, due: number, change: Partial<Train> = {}): Train => ({
    number,
    terminal: 9,
    approach: [0, 1, 2, 3, 4, 5].map((stop) => ({ stop, time: due - (5 - stop) * 120 })),
    arrive: due + 600,
    isLast: false,
    ...change
  });
  const subway = (trains: Train[], line = "2호선"): Journey => ({
    ...journey,
    legs: [journey.legs[0], { ...ride, line: { name: line, kind: "지하철" }, trains }]
  });
  const train = { id: "", line: "2호선", number: 2001, at: "강남", ago: 30, towards: "종합운동장", terminal: "잠실나루", isExpress: false };
  const see = (runs: Train[], trains: Partial<LiveTrain>[], at = AT + 900) =>
    look(subway(runs), stops, { trains: trains.map((each) => ({ ...train, ...each })) }, at, true);

  it("시각표에서 번호가 같은 열차를 찾아, 제때 오면 시각표대로 늦으면 늦은 만큼 늦게 온다고 본다", () => {
    const runs = [run(2001, AT + 1200)];
    // 시각표로는 강남에 AT + 840에 있을 열차다.
    expect(see(runs, [{}], AT + 860).vehicles).toMatchObject([{ ahead: [3, 4, 5], arrival: AT + 1200, rideTime: 600 }]);
    // 330초 늦었고, 남은 360초를 조금 서둘러 온다.
    expect(see(runs, [{}], AT + 1200).vehicles[0].arrival).toBe(AT + 1170 + 306);
    // 다음 역에 닿았다는 소식이 늦어지면 그만큼 미룬다.
    expect(see(runs, [{ ago: 400 }], AT + 1500).vehicles[0].arrival).toBe(AT + 1500 + 204);
  });

  it("기점에서 기다리거나 기점으로 가는 중인 열차는 시각표대로 떠난다", () => {
    const runs = [run(2001, AT + 1200)];
    for (const at of ["서초", "방배"]) {
      const { vehicles } = see(runs, [{ at, ago: 1500 }], AT);
      expect(vehicles, at).toMatchObject([{ ahead: [1, 2, 3, 4, 5], arrival: AT + 1200, place: { x: 0, y: 0 } }]);
    }
  });

  it("번호가 같아도 시각표보다 한참 앞서 와 있으면, 지금 거기를 지날 다른 열차로 본다", () => {
    const runs = [run(2001, AT + 1200), run(2003, AT + 1800)];
    expect(see(runs, [{ number: 2003 }], AT + 860).vehicles).toMatchObject([{ arrival: AT + 1200 }]);
    // 기점에서는 떠날 때까지 기다리는 중일 수 있다.
    expect(see(runs, [{ number: 2003, at: "서초" }], AT + 860).vehicles).toMatchObject([{ arrival: AT + 1800 }]);
  });

  it("이미 떠난 열차와 위치를 오래 알려 오지 않은 열차는 뺀다", () => {
    const runs = [run(2001, AT + 1200), run(2003, AT + 1500)];
    expect(see(runs, [{ at: "삼성", ago: 20 }], AT + 1210).vehicles).toMatchObject([{ ahead: [], arrival: AT + 1200 }]);
    expect(see(runs, [{ at: "삼성", ago: 90 }], AT + 1280).vehicles).toEqual([]);
    expect(see(runs, [{ number: 2003, ago: 700 }], AT + 1800).vehicles).toEqual([]);
  });

  it("번호를 모르는 열차는 지금 그 역을 지날 열차로 보되, 완행이고 방향과 종착역이 맞아야 한다", () => {
    const unknown = { number: null, ago: null };
    const { vehicles } = see(
      [run(2001, AT + 1200), run(2003, AT + 1800)],
      [
        { ...unknown, id: "앞차" },
        { ...unknown, id: "뒤차", at: "서초" },
        { ...unknown, id: "반대", towards: "선릉" },
        { ...unknown, id: "먼저 끝남", terminal: "잠실새내" },
        { ...unknown, id: "급행", isExpress: true },
        { ...unknown, id: "다른 노선", line: "신분당선" }
      ],
      AT + 1080
    );
    // 앞차는 두 역 앞(선릉)을 지났을 때인데 아직 강남에 있다. 빨라야 이제 역삼에 닿는다.
    expect(vehicles.map(({ id, arrival }) => [id, arrival])).toEqual([
      ["앞차", AT + 1080 + 204],
      ["뒤차", AT + 1800]
    ]);
  });

  it("뒤에 오는 급행이 먼저 내려 주면 급행을 고른다", () => {
    const runs = [run(2001, AT + 1200), run(9501, AT + 1260, { arrive: AT + 1600, isLast: true })];
    const { mine } = see(runs, [{ id: "완행" }, { id: "급행", number: 9501, isExpress: true }]);
    expect(mine).toMatchObject({ id: "급행", isLast: true, rideTime: 340 });
  });

  it("실시간 정보에 적힌 이름으로 묻고, 알려 주지 않는 노선은 묻지 않는다", () => {
    const query = (line: string, name: string) =>
      liveQuery({ ...ride, line: { name: line, kind: "지하철" }, approach: [{ stop: 0, order: 0 }] }, { names: [name] } as unknown as Stops);
    expect(query("2호선", "삼성역")).toBe(`station=${encodeURIComponent("삼성")}`);
    expect(query("5호선", "올림픽공원역")).toBe(`station=${encodeURIComponent("올림픽공원(한국체대)")}`);
    expect(query("9호선", "올림픽공원역")).toBe(`station=${encodeURIComponent("올림픽공원")}`);
    expect(query("에버라인", "기흥역")).toBeNull();
    expect(liveQuery(ride, stops)).toBe("route=S100100025&stop=6&to=10");
    expect(liveQuery({ ...ride, line: { ...ride.line, route: "G234000026" } }, stops)).toBe("route=G234000026&stop=6");
  });

  it("이름이 다르게 적혀도 같은 역인 줄 안다", () => {
    expect(isSameStation("1호선", "평택지제역", "지제")).toBe(true);
    expect(isSameStation("6호선", "응암역", "응암순환(상선)")).toBe(true);
    expect(isSameStation("8호선", "천호역", "천호(풍납토성)")).toBe(true);
    expect(isSameStation("GTX-A", "서울역", "서울역")).toBe(true);
    expect(isSameStation("2호선", "신촌역", "신천")).toBe(false);
  });

  it("같은 역도 노선마다 올라 있는 이름으로 묻는다", () => {
    expect(liveNameOf("1호선", "서울역")).toBe("서울");
    expect(liveNameOf("GTX-A", "서울역")).toBe("서울역");
  });
});

describe("지도에서 움직이는 차", async () => {
  // Node에는 캔버스가 없다.
  vi.stubGlobal("Path2D", class {});
  const { Fleets } = await import("../src/map/fleets.ts");
  const fleet = (x: number, seconds: number | null, seenAt: number): Fleet => ({
    ...{ label: "146", background: "", color: "", isTrain: false, hasMine: true, seenAt },
    vehicles: [{ id: "1", place: { x, y: 0 }, ahead: [{ x: 500, y: 0 }, { x: 1000, y: 0 }], seconds }]
  });
  const xAt = (fleets: InstanceType<typeof Fleets>, now: number) => fleets.placedAt(now)[0].vehicles[0].path[0].x;

  it("답이 없는 동안 도착 예정에 맞춰 가고, 90초가 지나면 멈춘다", () => {
    const fleets = new Fleets();
    fleets.change([fleet(0, 200, 0)], 0);
    expect(xAt(fleets, 30_000)).toBeCloseTo(150);
    expect(xAt(fleets, 90_000)).toBeCloseTo(450);
    expect(xAt(fleets, 300_000)).toBeCloseTo(450);
  });

  it("어림보다 덜 온 답을 받아도 뛰지 않고 옮겨 간다", () => {
    const fleets = new Fleets();
    fleets.change([fleet(0, 200, 0)], 0);
    fleets.change([fleet(200, 200, 60_000)], 60_000);
    expect(xAt(fleets, 60_000)).toBeCloseTo(300);
    expect(xAt(fleets, 65_000)).toBeCloseTo(220);
  });
});
