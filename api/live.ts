import type { LiveBus, LiveBuses, LiveSignals, LiveTrain, LiveTrains, SignalSide } from "../src/live/live.ts";

/**
 * 다가오는 차가 어디쯤 왔는지, 신호등이 언제 바뀌는지 공공데이터에 물어 한 가지 꼴로 답한다. 인증키가 브라우저에 드러나지 않게 서버를 거친다.
 *
 *   GET /api/live?route=S100100025&stop=23   노선 번호와 타는 곳의 순번. 맨 앞 글자가 지역이다(S 서울 · G 경기 · I 인천).
 *       &to=41                               내리는 곳의 순번. 붙이면 서울 버스는 거기까지 지금 얼마나 걸리는지도 답한다.
 *   GET /api/live?station=강남                지하철역
 *   GET /api/live?crossroad=20386            서울 교차로의 보행 신호. 번호는 src/data/crossroads.json에 있다.
 *
 * 베르셀이 이 파일 하나만 따로 돌리므로 다른 파일은 형만 빌려 쓴다.
 */
export default {
  async fetch(request: Request): Promise<Response> {
    const { searchParams } = new URL(request.url);
    const [, region, id] = /^([SGI])(\d{9}|ICB\d{9})$/.exec(searchParams.get("route") ?? "") ?? [];
    const stop = Number(searchParams.get("stop"));
    const to = Number(searchParams.get("to"));
    const station = searchParams.get("station") ?? "";
    const crossroad = searchParams.get("crossroad") ?? "";
    try {
      if (region && stop > 0) return answer(await busesTo[region as Region](id, stop, to));
      if (/^[가-힣\w().,· ]{1,20}$/.test(station)) return answer({ trains: await trainsTo(station) });
      if (/^\d{1,5}$/.test(crossroad)) return answer({ signals: await signalsAt(crossroad) });
      return Response.json({ error: "route와 stop, station, crossroad 가운데 하나가 있어야 해요." }, { status: 400 });
    } catch (error) {
      // 요청 주소에 인증키가 들어 있으므로 까닭은 이름만 적는다.
      console.error("실시간 정보를 받지 못했어요.", error instanceof Upstream ? error.message : (error as Error).name);
      return Response.json({ error: "실시간 정보를 받지 못했어요." }, { status: 502 });
    }
  }
};

/** 같은 곳을 보는 사람이 많아도 10초에 한 번만 묻는다. */
const answer = (body: LiveBuses | LiveTrains | LiveSignals) =>
  Response.json(body, { headers: { "Cache-Control": "public, max-age=5, s-maxage=10" } });

const SEOUL = "http://ws.bus.go.kr/api/rest";
const GYEONGGI = "https://apis.data.go.kr/6410000";
const NATIONWIDE = "https://apis.data.go.kr/1613000";
const INCHEON = "23";
const SUBWAY = "http://swopenapi.seoul.go.kr/api/subway";
const SIGNALS = "https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/v2xSignalPhaseTimingFusionCurrentInfo/1.0";

type Region = "S" | "G" | "I";
type Row = Record<string, string | number | null | undefined>;

/** 이보다 멀리 있는 차는 언제 올지 말하기 이르다. */
const FAR_STOPS = 40;
/** 위치를 이만큼(초) 새로 알려 오지 않은 버스는 운행을 마친 것이다. 15분쯤 지나야 목록에서 사라진다. */
const STALE_SECONDS = 5 * 60;

const busesTo: Record<Region, (route: string, stop: number, to: number) => Promise<LiveBuses>> = {
  async S(busRouteId, stop, to) {
    const [arrivals, positions] = await Promise.all([
      askSeoul("arrive/getArrInfoByRouteAll", { busRouteId }),
      askSeoul("buspos/getBusPosByRtid", { busRouteId })
    ]);
    const here = arrivals.find(({ staOrd }) => Number(staOrd) === stop);
    const seconds = new Map(
      here && [1, 2].filter((n) => !isTurning(here, n)).map((n) => [here[`vehId${n}`], Number(here[`traTime${n}`]) - ageOf(here.mkTm)])
    );
    const buses = positions
      .filter(({ isrunyn, dataTm }) => isrunyn !== "0" && ageOf(dataTm) < STALE_SECONDS)
      .filter(({ sectOrd }) => isComing(Number(sectOrd), stop))
      .map(({ vehId, sectOrd, gpsX, gpsY, islastyn }) => ({
        id: String(vehId),
        seconds: seconds.get(vehId) ?? null,
        order: Number(sectOrd),
        lat: Number(gpsY),
        lon: Number(gpsX),
        isLast: islastyn === "1"
      }));
    return { buses, isOver: here?.arrmsg1 === "운행종료", ...(to > stop && { aboard: secondsBetween(arrivals, stop, to) }) };
  },

  /** 어느 차가 몇 정류장 전에 있는지만 알려 준다. */
  async G(routeId, stop) {
    const stationId = await stationIdOf(`G${routeId}`, stop, async () =>
      (await askGyeonggi("busrouteservice/v2/getBusRouteStationListv2", { routeId }, "busRouteStationList")).map(
        ({ stationSeq, stationId }) => [Number(stationSeq), String(stationId)]
      )
    );
    const [here] = await askGyeonggi(
      "busarrivalservice/v2/getBusArrivalItemv2",
      { routeId, stationId, staOrder: String(stop) },
      "busArrivalItem"
    );
    const buses = [1, 2]
      .filter((n) => here?.[`vehId${n}`])
      .map((n) => ({
        id: String(here[`vehId${n}`]),
        seconds: Number(here[`predictTimeSec${n}`]) || Number(here[`predictTime${n}`]) * 60,
        order: stop - Number(here[`locationNo${n}`]),
        isLast: false
      }));
    return { buses, isOver: here?.flag === "STOP" };
  },

  /** 도착 시각에는 차량 번호가 없어서, 몇 정류장 전인지가 가장 비슷한 차에 붙인다. */
  async I(routeId, stop) {
    const nodeId = await stationIdOf(`I${routeId}`, stop, async () =>
      (await askIncheon("BusRouteInfoInqireService/getRouteAcctoThrghSttnList", { routeId })).map(
        ({ nodeord, nodeid }) => [Number(nodeord), String(nodeid)]
      )
    );
    const [arrivals, positions] = await Promise.all([
      askIncheon("ArvlInfoInqireService/getSttnAcctoSpcifyRouteBusArvlPrearngeInfoList", { routeId, nodeId }),
      askIncheon("BusLcInfoInqireService/getRouteAcctoBusLcList", { routeId })
    ]);
    const buses = positions
      .filter(({ nodeord }) => isComing(Number(nodeord), stop))
      .map(({ vehicleno, nodeord, gpslati, gpslong }) => ({
        id: String(vehicleno),
        seconds: null as number | null,
        order: Number(nodeord),
        lat: Number(gpslati),
        lon: Number(gpslong),
        isLast: false
      }));
    for (const { arrtime, arrprevstationcnt } of arrivals) {
      const order = stop - Number(arrprevstationcnt);
      const gap = (bus: LiveBus) => Math.abs(bus.order - order);
      const [bus] = buses.filter(({ seconds }) => seconds === null).sort((a, b) => gap(a) - gap(b));
      if (bus && gap(bus) <= 1) bus.seconds = Number(arrtime);
    }
    return { buses };
  }
};

/** 회차 지점을 아직 돌지 않은 차인지. 그 뒤 정류장에는 한 바퀴를 더 도는 시간이 적혀 있어, 언제 올지 모르는 것으로 본다. */
const isTurning = (row: Row, n: number) => row[`arrmsg${n}`] === "회차대기";

/** 이보다 많은 구간을 알 때만 나머지도 그만큼 걸린다고 본다. */
const KNOWN_ENOUGH = 0.8;

/** 정류장마다 다음 두 차가 언제 닿을지 알려 준다. 같은 차가 이웃한 두 곳에 닿는 때의 차이를 이어 붙인다. */
function secondsBetween(arrivals: Row[], from: number, to: number): number | null {
  const byOrder = new Map(
    arrivals.map((row) => [
      Number(row.staOrd),
      [1, 2].map((n) => ({ bus: row[`vehId${n}`], at: Number(row[`traTime${n}`]), turning: isTurning(row, n) }))
    ])
  );
  const gaps = Array.from({ length: to - from }, (_, i) => {
    const [here = [], next = []] = [byOrder.get(from + i), byOrder.get(from + i + 1)];
    for (const { bus, at, turning } of here) {
      const later = at > 0 && next.find((each) => each.bus === bus && each.turning === turning);
      if (later) return Math.max(later.at - at, 0);
    }
    return null;
  }).filter((gap) => gap !== null);
  if (gaps.length < (to - from) * KNOWN_ENOUGH) return null;
  return Math.round((gaps.reduce((sum, gap) => sum + gap, 0) * (to - from)) / gaps.length);
}

const isComing = (order: number, stop: number) => order < stop && order >= stop - FAR_STOPS;

/** subwayId로 적힌 노선 */
const SUBWAY_LINES: Record<string, string> = {
  1001: "1호선",
  1002: "2호선",
  1003: "3호선",
  1004: "4호선",
  1005: "5호선",
  1006: "6호선",
  1007: "7호선",
  1008: "8호선",
  1009: "9호선",
  1032: "GTX-A",
  1063: "경의중앙선",
  1065: "공항철도",
  1067: "경춘선",
  1075: "수인분당선",
  1077: "신분당선",
  1081: "경강선",
  1092: "우이신설선",
  1093: "서해선",
  1094: "신림선"
};

async function trainsTo(station: string): Promise<LiveTrain[]> {
  const trains = (await rowsAt(station))
    .filter(({ arvlCd }) => arvlCd !== LEFT)
    .map((train) => {
      const line = SUBWAY_LINES[String(train.subwayId)] ?? "";
      const id = String(train.btrainNo);
      const [, towards = ""] = /- (.+?)방면/.exec(String(train.trainLineNm)) ?? [];
      // 신분당선은 열차번호 대신 차량 번호를 주고 시계도 몇 분 빠르다.
      const isVague = line === "신분당선";
      return {
        id: `${line} ${id}`,
        line,
        number: isVague ? null : numberOf(line, id),
        at: String(train.arvlMsg3),
        ago: isVague ? null : ageOf(train.recptnDt),
        towards,
        terminal: String(train.bstatnNm),
        isExpress: train.btrainSttus !== "일반"
      };
    });
  // 1호선은 두 운영사가 같은 열차를 따로 알려 주기도 한다. 나중에 적은 것만 남긴다.
  const oldestFirst = trains.toSorted((a, b) => (b.ago ?? 0) - (a.ago ?? 0));
  return [...new Map(oldestFirst.map((train) => [train.id, train])).values()];
}

/** 하루에 1,000번까지만 답해 주므로, 모든 역을 한 번에 받아 이만큼(ms) 나눠 쓴다. 밤 다섯 시간 동안 쉬지 않고 물어도 900번이다. */
const SHARED_MS = 20_000;
let everywhere: { at: number; rows: Promise<Row[]> } | null = null;

async function rowsAt(station: string): Promise<Row[]> {
  if (!everywhere || Date.now() - everywhere.at >= SHARED_MS) everywhere = { at: Date.now(), rows: askSubway("ALL") };
  try {
    return (await everywhere.rows).filter(({ statnNm }) => statnNm === station);
  } catch (error) {
    console.error("모든 역을 받지 못해 한 역만 물어요.", error instanceof Upstream ? error.message : (error as Error).name);
    return askSubway(`0/40/${encodeURIComponent(station)}`);
  }
}

async function askSubway(range: string): Promise<Row[]> {
  const key = process.env.SEOUL_SUBWAY_KEY ?? "";
  // 열차가 없거나 묻지 못했으면 errorMessage 없이 code만 온다. INFO-200은 오는 열차가 없다는 뜻이다.
  const { errorMessage, code = errorMessage?.code, realtimeArrivalList } = await ask(`${SUBWAY}/${key}/json/realtimeStationArrival/${range}`);
  if (!["INFO-000", "INFO-200"].includes(code)) throw new Upstream(`지하철 ${code}`);
  return listOf(realtimeArrivalList);
}

/** 물은 역을 이미 떠났다는 arvlCd */
const LEFT = "2";

/** 시각표에 적힌 열차번호. 2호선은 1과 5로 시작하는 지선 말고는 첫 숫자를 바꿔 알려 주기도 한다(3017 = 2017, 8512 = 2512). */
function numberOf(line: string, id: string): number {
  const digits = id.replace(/\D/g, "");
  return Number(line === "2호선" ? digits.replace(/^[^15]/, "2") : digits);
}

const SIDES: SignalSide[] = ["nt", "ne", "et", "se", "st", "sw", "wt", "nw"];
/** 언제 바뀔지 모르면 3,600초로 적혀 있다. */
const UNKNOWN_SECONDS = 3600;
/** 초록불이 끝나는 마지막 2초를 빨간불로 적기도 한다. 곧 초록불이 된다고 잘못 말하지 않게, 이보다 짧은 빨간불은 바뀌는 때로 본다. */
const BRIEF_RED = 3;
/** 이보다 오래 새로 알려 오지 않은 신호는 믿지 않는다. 보통 5초 안에 온다. */
const OLD_SIGNAL_SECONDS = 30;

async function signalsAt(itstId: string): Promise<LiveSignals["signals"]> {
  const query = new URLSearchParams({ apikey: process.env.SEOUL_SIGNAL_KEY ?? "", itstId, type: "json", numOfRows: "1" });
  const [now] = listOf(await ask(`${SIGNALS}?${query}`));
  const ago = (Date.now() - Number(now?.trsmUtcTime)) / 1000;
  if (!now || ago > OLD_SIGNAL_SECONDS) return {};
  return Object.fromEntries(
    SIDES.flatMap((side) => {
      const [written, state] = [Number(now[`${side}PdsgRmdrCs`] ?? NaN) / 10, now[`${side}PdsgStatNm`]];
      const isGreen = String(state).includes("Allowed");
      if (!state || !(written < UNKNOWN_SECONDS)) return [];
      return [[side, { isGreen, seconds: isGreen || written > BRIEF_RED ? Math.max(Math.round(written - ago), 0) : 0 }]];
    })
  );
}

/** 한국 시각으로 적힌 "2026-12-29 04:14:48.0"이나 "20261229041448"에서 지금까지 흐른 시간(초) */
function ageOf(writtenAt: Row[string]): number {
  const [year, month, day, hour, minute, second] = String(writtenAt).match(/^\d{4}|\d\d/g) ?? [];
  const at = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}+09:00`);
  return Number.isNaN(at) ? 0 : Math.max(Math.round((Date.now() - at) / 1000), 0);
}

/** 노선마다 순번별 정류장 번호. 바뀌는 일이 드물어 서버가 떠 있는 동안 다시 묻지 않는다. */
const stationIds = new Map<string, Promise<Map<number, string>>>();

async function stationIdOf(route: string, stop: number, load: () => Promise<[number, string][]>): Promise<string> {
  let ids = stationIds.get(route);
  if (!ids) {
    ids = load().then((entries) => new Map(entries));
    stationIds.set(route, ids);
    ids.catch(() => stationIds.delete(route));
  }
  const id = (await ids).get(stop);
  if (!id) throw new Upstream("노선에 없는 순번");
  return id;
}

/** 공공데이터 쪽에서 생긴 문제 */
class Upstream extends Error {}

async function askSeoul(path: string, params: Record<string, string>): Promise<Row[]> {
  const { msgHeader, msgBody } = await ask(`${SEOUL}/${path}`, { ...params, resultType: "json" });
  // 4는 결과가 없다는 뜻이다.
  if (!["0", "4"].includes(msgHeader.headerCd)) throw new Upstream(`서울 ${msgHeader.headerCd}`);
  return listOf(msgBody?.itemList);
}

async function askGyeonggi(path: string, params: Record<string, string>, list: string): Promise<Row[]> {
  const { msgHeader, msgBody } = (await ask(`${GYEONGGI}/${path}`, { ...params, format: "json" })).response;
  if (![0, 4].includes(Number(msgHeader.resultCode))) throw new Upstream(`경기 ${msgHeader.resultCode}`);
  return listOf(msgBody?.[list]);
}

async function askIncheon(path: string, params: Record<string, string>): Promise<Row[]> {
  const query = { ...params, cityCode: INCHEON, numOfRows: "400", _type: "json" };
  const { header, body } = (await ask(`${NATIONWIDE}/${path}`, query)).response;
  if (header.resultCode !== "00") throw new Upstream(`인천 ${header.resultCode}`);
  return listOf(body?.items?.item);
}

/** params가 있으면 공공데이터포털 인증키를 붙인다. */
async function ask(url: string, params?: Record<string, string>): Promise<any> {
  // 포털은 같은 키를 두 가지로 적어 준다. 어느 쪽을 넣었어도 되게 푼다.
  const serviceKey = decodeURIComponent(process.env.DATA_GO_KR_KEY ?? "");
  const query = params ? `?${new URLSearchParams({ ...params, serviceKey })}` : "";
  const response = await fetch(url + query, { signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Upstream(`HTTP ${response.status}`);
  return response.json();
}

/** 하나뿐이면 배열이 아니라 그대로, 없으면 빈 글자로 온다. */
const listOf = (rows: Row | Row[] | "" | null | undefined): Row[] => (Array.isArray(rows) ? rows : rows ? [rows] : []);
