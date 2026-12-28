import type { Journey, Ride } from "../engine/journey.ts";
import { toPlane, type Point } from "../network/geo.ts";
import { pointOf, type Stops } from "../network/network.ts";
import type { LiveBuses, LiveTrains } from "./live.ts";

/** 처음 탈 차가 지금 어디쯤 있는지 */
export interface Live {
  ride: Ride;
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
  /** 타는 곳까지 남은 정류장. 들어오는 중이면 0 */
  stopsAway: number;
  /** 타는 곳에 닿는 시각(초). 아직 모르면 null */
  arrival: number | null;
  isLast: boolean;
}

/** 실시간 도착을 알려 주는 지하철 노선 */
const LIVE_SUBWAYS = new Set([
  ...Array.from({ length: 9 }, (_, i) => `${i + 1}호선`),
  ...["경의중앙선", "공항철도", "경춘선", "수인분당선", "신분당선", "경강선", "우이신설선", "서해선"]
]);

export const firstRide = ({ legs }: Journey) => legs.find((leg) => leg.mode === "ride");

/** 이 차가 어디쯤 왔는지 api/live에 물을 말. 알 수 없는 노선이면 null */
export function liveQuery({ line, approach }: Ride, { names }: Stops): string | null {
  const { stop, order } = approach.at(-1)!;
  if (line.route) return `route=${line.route}&stop=${order}`;
  return LIVE_SUBWAYS.has(line.name) ? `station=${encodeURIComponent(stationKey(names[stop]))}` : null;
}

/** 타는 곳에 이만큼 늦게 닿아도 탈 수 있다고 본다. 차가 서 있는 시간이다. */
const DWELL = 20;
/** 막차라는 차가 시각표보다 이만큼 넘게 일찍 오면, 내가 탈 막차가 아니라 다른 행선지의 막차다. */
const FAR_EARLY = 20 * 60;
/** 첫차가 나서기 전에도 운행이 끝났다고 나온다. 첫차 시각에서 이만큼 지난 뒤에만 그 말을 믿는다. */
const OPENING = 30 * 60;

/** readyAt에 타는 곳에 닿으면 탈 수 있는지. 언제 올지 모르는 차는 못 탄다고 본다. */
export const canCatch = ({ arrival }: Approaching, readyAt: number) => arrival !== null && arrival + DWELL >= readyAt;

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
  const vehicles = approachingOf(ride, stops, answer, at);
  const isMyLast = ({ isLast, arrival }: Approaching) =>
    isLast && arrival !== null && arrival > ride.depart - FAR_EARLY;

  const mine =
    vehicles.find((vehicle) => canCatch(vehicle, Math.max(leave, at) + walk)) ??
    // 막차가 예정보다 일찍 오면 그 차에 맞춰 먼저 나선다.
    vehicles.find((vehicle) => canLeaveEarlier && isMyLast(vehicle) && canCatch(vehicle, at + walk)) ??
    null;
  const isOver = "isOver" in answer && answer.isOver === true && at > ride.opensAt + OPENING;
  return { ride, walk, vehicles, mine, isGone: !mine && (isOver || vehicles.slice(-1).some(isMyLast)) };
}

/** 실시간으로 보고 나설 때 두는 여유 */
const SIGHTED_MARGIN = 60;

/** 막차가 실제로 오는 시각에 맞춘 마감. 차가 늦어도 시각표의 마감(leave)이 지난 뒤에만 늦춘다. */
export function lastCallOf({ mine, walk }: Live, leave: number, now: number): number {
  if (!mine) return leave;
  const until = mine.arrival! - walk - SIGHTED_MARGIN;
  return Math.max(now > leave ? until : Math.min(until, leave), now);
}

/** 답에서 타러 갈 수 있는 차만 골라 가까운 순서로 놓는다. */
function approachingOf(ride: Ride, stops: Stops, answer: LiveBuses | LiveTrains, at: number): Approaching[] {
  const { approach } = ride;
  const here = approach.length - 1;
  const found = "buses" in answer ? placeBuses(ride, answer) : placeTrains(ride, stops, answer);
  return found
    .filter(({ position }) => position >= 0 && position <= here)
    .map(({ position, vehicle, spot }) => ({
      id: vehicle.id,
      place: spot ?? pointOf(stops, approach[position].stop),
      stopsAway: here - position,
      arrival: vehicle.seconds === null ? null : at + vehicle.seconds,
      isLast: vehicle.isLast
    }))
    .sort((a, b) => a.stopsAway - b.stopsAway || (a.arrival ?? Infinity) - (b.arrival ?? Infinity));
}

/** position은 차가 approach에서 어디까지 왔는지다. 서지 않고 지나가는 지점에 있으면 바로 앞 정류장으로 친다. */
function placeBuses({ approach }: Ride, { buses }: LiveBuses) {
  return buses.map((bus) => ({
    vehicle: bus,
    position: approach.findLastIndex(({ order }) => order <= bus.order),
    spot: bus.lat && bus.lon ? toPlane({ lat: bus.lat, lon: bus.lon }) : null
  }));
}

function placeTrains({ line, approach, stops: ahead }: Ride, { names }: Stops, { trains }: LiveTrains) {
  const [next, ...rest] = ahead.slice(1).map((stop) => stationKey(names[stop]));
  const passed = approach.map(({ stop }) => stationKey(names[stop]));
  /** 내릴 역까지 가지 않고 끝나는 열차 */
  const endsEarly = (terminal: string) => [next, ...rest].slice(0, -1).includes(terminal);
  return trains
    .filter(
      (train) =>
        train.line === line.name && stationKey(train.towards) === next && !endsEarly(stationKey(train.terminal))
    )
    .map((train) => ({ vehicle: train, position: passed.lastIndexOf(stationKey(train.at)), spot: null }));
}

/** "천호(풍납토성)"과 "천호역"처럼 달리 적힌 같은 역 */
const stationKey = (name: string) => name.replace(/\(.*\)|[\s.]|역$/g, "");
