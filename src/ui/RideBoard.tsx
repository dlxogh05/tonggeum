import { useEffect, useMemo } from "react";
import { useLive } from "../app/useLive.ts";
import { onwardFrom } from "../engine/along.ts";
import type { Journey, Ride } from "../engine/journey.ts";
import type { Live } from "../live/approaching.ts";
import type { StopsFile } from "../network/format.ts";
import type { Stops } from "../network/network.ts";
import { formatDuration, formatTime, hours, type ServiceDay } from "../plan/clock.ts";
import { LiveStatus } from "./LiveStatus.tsx";
import type { Option } from "./PlaceCard.tsx";
import "./RideBoard.css";
import { useAnswer } from "./useAnswer.ts";

/** 구간의 시각표와 차 위치를 찾는 데 드는 것 */
export interface BoardSource {
  stops: Stops;
  /** 어느 날 시각표인지. 첫차는 다음 날 것이라 shift만큼 늦춰서 보인다. */
  day: ServiceDay;
  shift: number;
  /** 지금 시각. 오늘이 아닌 날을 보고 있으면 null */
  now: number | null;
  collectedOn: StopsFile["collectedOn"] | null;
  /** 이 차들을 지도에서도 보여 준다. 접으면 null */
  onLive(live: Live | null): void;
  onShow(): void;
}

interface Props extends BoardSource {
  journey: Journey;
  /** 몇 번째 구간의 차인지 */
  leg: number;
  /** 처음 타는 차라 이미 묻고 있으면 그 답 */
  known: Live | null;
}

/** 내가 탈 차의 앞뒤로 이만큼씩 보인다. */
const BEFORE = 3;
const AFTER = 4;
/** 열차는 시각표에서 앞뒤 한 시간 안의 것과만 맞춰 본다. */
const TRAIN_REACH = hours(1);
/** 이보다 나중에 탈 버스는 아직 나서지도 않았다. */
const BUS_REACH = hours(2);

/** 타는 곳에 언제언제 오는지와, 지금 어디쯤 오고 있는지 */
export function RideBoard({ journey, leg, known, stops, day, shift, now, collectedOn, onLive, onShow }: Props) {
  const ride = journey.legs[leg] as Ride;
  const { line, stops: passed } = ride;
  const [from, to] = [passed[0], passed.at(-1)!];
  const board = useAnswer(
    "findDepartures",
    useMemo(() => ({ day, line, from, to }), [day, line, from, to])
  );

  const isKnown = known !== null;
  // 이 차를 타는 데서 시작하는 나머지 길로 묻는다.
  const options = useMemo<(Option | null)[]>(
    () => [isKnown ? null : { kind: "last", journey: onwardFrom(journey, leg) }],
    [isKnown, journey, leg]
  );
  const reach = line.kind === "지하철" ? TRAIN_REACH : BUS_REACH;
  const [own] = useLive(options, { stops, now, watched: "last", within: reach });
  const live = known ?? own;
  useEffect(() => {
    onLive(live);
    return () => onLive(null);
  }, [live, onLive]);

  const source = sourceOf(ride);
  const collected = collectedOn?.[source.what];
  return (
    <div className="ride-board">
      {now !== null && (
        <>
          {live && !isKnown && <LiveStatus live={live} stopNames={stops.names} onShow={onShow} />}
          {!live && <p>{describeSilence(ride.depart - now, reach)}</p>}
        </>
      )}
      {board.output && <Times times={board.output.times.map((time) => time + shift)} every={board.output.every} ride={ride} />}
      {board.output && (
        <p className="source">
          {source.who} 시각표{collected && ` · ${formatDate(collected)} 받음`}
        </p>
      )}
    </div>
  );
}

function describeSilence(left: number, reach: number): string {
  if (left >= reach) return `타기 ${formatDuration(reach)} 전부터 어디까지 왔는지 보여요.`;
  return "지금 어디까지 왔는지는 알 수 없어요.";
}

/** 첫차와 막차만 알려진 노선이면 그 둘과 간격을, 아니면 내가 탈 차의 앞뒤를 보인다. */
function Times({ times, every, ride }: { times: number[]; every: [number, number] | null; ride: Ride }) {
  const { depart, slack } = ride;
  if (times.length === 0) return null;
  if (every) {
    const [often, seldom] = every.map(formatDuration);
    return (
      <p className="service">
        첫차 <time>{formatTime(times[0])}</time> · {often === seldom ? often : `${often}~${seldom}`}마다 · 막차{" "}
        <time>{formatTime(times.at(-1)!)}</time>
      </p>
    );
  }
  // 어림한 버스는 이르게 올 것까지 셈해 나가 있으므로, 적힌 시각은 depart보다 늦다.
  const mine = times.findIndex((time) => time >= depart && time <= depart + Math.max(slack, 60));
  const at = mine < 0 ? times.findIndex((time) => time >= depart) : mine;
  const first = Math.max((at < 0 ? times.length : at) - BEFORE, 0);
  const nameOf = (time: number) =>
    times.length === 1 ? "하루 한 번" : time === times[0] ? "첫차" : time === times.at(-1) ? "막차" : null;
  return (
    <ol>
      {times.slice(first, first + BEFORE + AFTER).map((time, i) => (
        <li key={time} aria-current={first + i === mine || undefined}>
          <time>{formatTime(time)}</time>
          {nameOf(time) && <small>{nameOf(time)}</small>}
        </li>
      ))}
    </ol>
  );
}

const NUMBERED_SUBWAY = /^\d호선$/;
/** 운영사 누리집에서 시각표를 받은 노선 */
const OWN_BOARDS = ["신분당선", "GTX-A"];

/** 누가 낸 시각표인지. what은 자료를 받은 날을 찾는 이름이다. */
function sourceOf({ line }: Ride): { who: string; what: string } {
  if (line.kind === "지하철") {
    if (OWN_BOARDS.includes(line.name)) return { who: `${line.name} 누리집`, what: line.name };
    return NUMBERED_SUBWAY.test(line.name)
      ? { who: "서울교통공사", what: "지하철 1~9호선" }
      : { who: "국가철도공단", what: "그 밖의 지하철" };
  }
  const region = line.route?.[0];
  if (region === "G") return { who: "경기도", what: "경기 버스" };
  if (region === "I") return { who: "국토교통부", what: "인천 버스" };
  return { who: "서울특별시", what: "서울 버스" };
}

/** "2026-12-30"을 "12월 30일"로 적는다. */
const formatDate = (date: string) => date.replace(/^\d+-0?(\d+)-0?(\d+)$/, "$1월 $2일");
