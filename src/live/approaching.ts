import type { Journey, Ride, Seen } from "../engine/journey.ts";
import type { Train } from "../engine/trains.ts";
import { toPlane, type Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";
import type { LiveBuses, LiveTrain, LiveTrains } from "./live.ts";
import { isSameStation, liveNameOf } from "./stations.ts";

/** 처음 탈 차가 지금 어디쯤 있는지 */
export interface Live {
  ride: Ride;
  /** 차들의 자리를 본 시각(초) */
  at: number;
  /** 타는 곳까지 가는 데 걸리는 시간 */
  walk: number;
  /** 가까운 차가 앞에 온다. */
  vehicles: Approaching[];
  /** 이 길로 나서면 타게 될 차. 아직 모르면 null */
  mine: Approaching | null;
  /** 막차가 이미 갔거나 먼저 지나가 버려서, 이 길로 나서면 탈 차가 없는지 */
  isGone: boolean;
}

/** 타는 곳으로 다가오는 차 한 대 */
export interface Approaching {
  id: string;
  /** 지금 있는 곳 */
  place: Point;
  /** 지금 있거나 막 지난 정류장 */
  at: number;
  /** 여기부터 타는 곳까지 남은 정류장. 들어오는 중이면 비어 있다. */
  ahead: number[];
  /** 타는 곳에 닿는 시각(초). 아직 모르면 null */
  arrival: number | null;
  /** 타고서 내리는 곳까지 걸리는 시간(초) */
  rideTime: number;
  /** 행선지. 정류장 번호 */
  towards: number;
  isLast: boolean;
}

/** 실시간 도착을 알려 주는 지하철 노선 */
const LIVE_SUBWAYS = new Set([
  ...Array.from({ length: 9 }, (_, i) => `${i + 1}호선`),
  ...["경의중앙선", "공항철도", "경춘선", "수인분당선", "신분당선", "GTX-A", "경강선", "우이신설선", "서해선", "신림선"]
]);

export const firstRide = ({ legs }: Journey) => legs.find((leg) => leg.mode === "ride");

/** 이 차가 어디쯤 왔는지 api/live에 물을 말. 알 수 없는 노선이면 null */
export function liveQuery({ line, approach, alightOrder }: Ride, { names }: Stops): string | null {
  const { stop, order } = approach.at(-1)!;
  if (line.route) return `route=${line.route}&stop=${order}${line.route.startsWith("S") ? `&to=${alightOrder}` : ""}`;
  return LIVE_SUBWAYS.has(line.name) ? `station=${encodeURIComponent(liveNameOf(line.name, names[stop]))}` : null;
}

/** 타는 곳에 이만큼 늦게 닿아도 탈 수 있다고 본다. 차가 서 있는 시간이다. */
const DWELL = 20;
/** 막차라는 차가 시각표보다 이만큼 넘게 일찍 오면, 내가 탈 막차가 아니라 다른 행선지의 막차다. */
const FAR_EARLY = 20 * 60;
/** 첫차가 나서기 전에도 운행이 끝났다고 나온다. 첫차 시각에서 이만큼 지난 뒤에만 그 말을 믿는다. */
const OPENING = 30 * 60;

/** readyAt에 타는 곳에 닿으면 탈 수 있는지. 언제 올지 모르는 차는 못 탄다고 본다. */
export const canCatch = ({ arrival }: Approaching, readyAt: number) => arrival !== null && arrival + DWELL >= readyAt;

/** 이 차가 내가 탈 막차인지 */
export const isLastOf = ({ depart }: Ride, { isLast, arrival }: Approaching) =>
  isLast && arrival !== null && arrival > depart - FAR_EARLY;

/** 언제 오는지 아는 차를 탔을 때 */
export const boarded = ({ arrival, rideTime, towards }: Approaching): Seen => ({
  depart: arrival!,
  arrive: arrival! + rideTime,
  towards
});

/** at에 받은 답에서 journey의 첫 차를 찾는다. canLeaveEarlier면 journey.leave는 마감이라 더 일찍 나서도 된다. */
export function look(
  { leave, legs }: Journey,
  stops: Stops,
  answer: LiveBuses | LiveTrains,
  at: number,
  canLeaveEarlier: boolean
): Live {
  const ride = legs.find((leg) => leg.mode === "ride")!;
  const walk = legs[0].mode === "walk" ? legs[0].seconds : 0;
  // 막차를 셈할 때는 길이 뚫려 있어도 시각표보다 빨리 내린다고 보지 않는다.
  const vehicles =
    "buses" in answer
      ? placeBuses(ride, stops, answer, at, Math.max(aboardNow(ride, answer), canLeaveEarlier ? ride.aboard : 0))
      : placeTrains(ride, stops, answer, at);
  const isMyLast = (vehicle: Approaching) => isLastOf(ride, vehicle);

  // 뒤에 오는 급행이 먼저 내려 주기도 한다.
  const [soonest] = vehicles
    .filter((vehicle) => canCatch(vehicle, Math.max(leave, at) + walk))
    .sort((a, b) => boarded(a).arrive - boarded(b).arrive);
  const mine =
    soonest ??
    // 막차가 예정보다 일찍 오면 그 차에 맞춰 먼저 나선다.
    vehicles.find((vehicle) => canLeaveEarlier && isMyLast(vehicle) && canCatch(vehicle, at + walk)) ??
    null;
  const isOver = "isOver" in answer && answer.isOver === true && at > ride.opensAt + OPENING;
  return { ride, at, walk, vehicles, mine, isGone: !mine && (isOver || vehicles.slice(-1).some(isMyLast)) };
}

/** 실시간으로 보고 나설 때 두는 여유 */
const SIGHTED_MARGIN = 60;

/** 막차가 실제로 오는 시각에 맞춘 마감. 차가 늦어도 시각표의 마감(leave)이 지난 뒤에만 늦춘다. */
export function lastCallOf({ mine, walk }: Live, leave: number, now: number): number {
  if (!mine) return leave;
  const until = mine.arrival! - walk - SIGHTED_MARGIN;
  return Math.max(now > leave ? until : Math.min(until, leave), now);
}

/** 지금 도로 사정으로 타고 가는 시간. 시각표와 이만큼 넘게 다르면 잘못 알려 온 것으로 본다. */
const PLAUSIBLE = { least: 0.5, most: 3 };

function aboardNow({ aboard }: Ride, { aboard: now }: LiveBuses): number {
  return now && now >= aboard * PLAUSIBLE.least && now <= aboard * PLAUSIBLE.most ? now : aboard;
}

/** 타는 곳으로 오는 버스를 가까운 순서로 놓는다. 서지 않고 지나가는 지점에 있으면 바로 앞 정류장으로 친다. */
function placeBuses(ride: Ride, stops: Stops, { buses }: LiveBuses, at: number, rideTime: number): Approaching[] {
  const { approach, towards } = ride;
  return buses
    .map((bus) => ({ bus, position: approach.findLastIndex(({ order }) => order <= bus.order) }))
    .filter(({ position }) => position >= 0)
    .map(({ bus, position }) => ({
      id: bus.id,
      place: bus.lat && bus.lon ? toPlane({ lat: bus.lat, lon: bus.lon }) : pointOf(stops, approach[position].stop),
      at: approach[position].stop,
      ahead: approach.slice(position + 1).map(({ stop }) => stop),
      arrival: bus.seconds === null ? null : at + bus.seconds,
      rideTime,
      towards,
      isLast: bus.isLast
    }))
    .sort((a, b) => a.ahead.length - b.ahead.length || (a.arrival ?? Infinity) - (b.arrival ?? Infinity));
}

/** 위치를 이만큼 새로 알려 오지 않은 열차는 어디 있는지 모른다고 본다. */
const STALE = 10 * 60;
/** 시각표보다 이만큼 넘게 앞서 있으면 다른 열차다. 역에 들어올 때 알려 오므로 떠나는 시각보다 3분쯤 이르기도 하다. */
const TOO_EARLY = 5 * 60;
/** 타는 곳에 닿은 지 이만큼 지난 열차는 떠났다고 본다. */
const GONE = 60;

/** 타는 곳에 와서 내리는 곳까지 가는 열차를 먼저 오는 순서로 놓는다. */
function placeTrains({ line, stops: route, trains: scheduled }: Ride, stops: Stops, { trains }: LiveTrains, at: number) {
  const isAt = (stop: number, seen: string) => isSameStation(line.name, stops.names[stop], seen);
  const positionOf = (train: LiveTrain, { approach }: Train) => approach.findIndex(({ stop }) => isAt(stop, train.at));
  /** 기점에서는 떠날 때까지 기다린다. */
  const canBe = (train: LiveTrain, run: Train) => {
    const position = positionOf(train, run);
    return position <= 0 || run.approach[position].time - at <= TOO_EARLY;
  };
  /**
   * 시각표에서 번호가 같은 열차. 그런 번호가 없거나 번호가 밀려 있으면(경의중앙선)
   * 행선지가 같고 지금쯤 거기를 지날 열차로 본다. 급행이면 타는 곳에 서는지 모르니 뺀다.
   */
  const findRun = (train: LiveTrain) => {
    const possible = scheduled.filter((run) => canBe(train, run));
    const own = possible.find(({ number }) => number === train.number);
    if (own || train.isExpress || !isAt(route[1], train.towards)) return own;
    const [nearest] = possible
      .filter(({ terminal }) => isAt(terminal, train.terminal))
      .map((run) => ({ run, position: positionOf(train, run) }))
      .filter(({ position }) => position >= 0)
      .sort((a, b) => driftOf(a.run, a.position, at) - driftOf(b.run, b.position, at));
    return nearest?.run;
  };

  return trains
    .filter((train) => train.line === line.name)
    .flatMap((train): Approaching | [] => {
      const run = findRun(train);
      if (!run) return [];
      // 지나는 역에 없으면 아직 기점으로 가는 중이다.
      const position = Math.max(positionOf(train, run), 0);
      const isWaiting = at < run.approach[0].time;
      if (!isWaiting && train.ago !== null && train.ago > STALE) return [];
      const due = run.approach.at(-1)!.time;
      // 시각표보다 먼저 떠나는 열차는 없다.
      const arrival = Math.max(comesAt(run, position, train.ago, at), due);
      if (arrival < at - GONE) return [];
      return {
        id: train.id,
        place: pointOf(stops, run.approach[position].stop),
        at: run.approach[position].stop,
        ahead: run.approach.slice(position + 1).map(({ stop }) => stop),
        arrival,
        rideTime: run.arrive - due,
        towards: run.terminal,
        isLast: run.isLast
      };
    })
    .sort((a, b) => a.arrival! - b.arrival!);
}

/** 열차가 position에 닿아 다음 역에 닿기 전이라면 시각표와 얼마나 어긋나 있는지 */
function driftOf({ approach }: Train, position: number, now: number): number {
  const { time } = approach[position];
  return Math.max(time - now, now - (approach[position + 1]?.time ?? time), 0);
}

/** 늦은 열차는 역에 서 있는 시간을 줄여 조금씩 따라잡는다. 근거는 docs/data.md에 있다. */
const CATCH_UP = 0.85;

/**
 * ago초 전에 position에 있던 열차가 타는 곳에 닿는 시각.
 * 다음 역에 닿았다는 소식이 아직 없으니, 지금 막 다음 역에 닿은 것보다 이를 수는 없다.
 */
function comesAt({ approach }: Train, position: number, ago: number | null, now: number): number {
  if (position === approach.length - 1) return now - (ago ?? 0);
  const left = (from: number) => (approach.at(-1)!.time - approach[from].time) * CATCH_UP;
  return Math.max(ago === null ? 0 : now - ago + left(position), now + left(position + 1));
}
