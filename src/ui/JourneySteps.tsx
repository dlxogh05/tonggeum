import { useState, type CSSProperties, type ReactNode } from "react";
import { readyTimesOf } from "../engine/along.ts";
import type { Journey, Leg, Ride, Walk } from "../engine/journey.ts";
import { firstRide, type Live } from "../live/approaching.ts";
import { accessSeconds, type Stops } from "../network/network.ts";
import { shortNameOf } from "../places/gazetteer.ts";
import { formatDuration, formatTime } from "../plan/clock.ts";
import { Icon } from "./Icon.tsx";
import { LineBadge } from "./LineBadge.tsx";
import { lineColors } from "./lines.ts";
import { LiveStatus } from "./LiveStatus.tsx";
import { RideBoard, type BoardSource } from "./RideBoard.tsx";
import "./JourneySteps.css";

interface Props {
  journey: Journey;
  from: string;
  home: string;
  /** 첫 차까지 뛰어가는 길인지 */
  isDash?: boolean;
  stops: Stops | null;
  /** 처음 탈 차가 지금 어디쯤 있는지 */
  live?: Live | null;
  /** 있으면 타는 구간마다 시간표를 펼쳐 볼 수 있다. */
  board?: BoardSource | null;
  /** 미리 가 보는 동안 지나고 있는 구간 */
  activeLeg?: number | null;
  /** 있으면 나설 시간을 달력에 넣는 단추를 보인다. */
  onRemind?(): void;
}

/** 나서서 집에 닿을 때까지 */
export function JourneySteps(props: Props) {
  const { journey, from, home, isDash = false, stops, live = null, board, activeLeg, onRemind } = props;
  const { legs } = journey;
  const isEstimated = legs.some((leg) => leg.mode === "ride" && leg.estimated);
  const readyTimes = readyTimesOf(journey);
  const first = firstRide(journey);
  const stopNames = stops?.names ?? [];
  return (
    <ol className="journey-steps">
      <li className="end">
        <time>{formatTime(journey.leave)}</time>
        <strong>{from}에서 나서기</strong>
        {onRemind && (
          <button type="button" className="remind" onClick={onRemind}>
            <Icon name="bell" /> 알림
          </button>
        )}
      </li>
      {legs.map((leg, i) => (
        <li key={i} className={leg.mode} aria-current={i === activeLeg ? "step" : undefined}>
          {leg.mode === "walk" ? (
            <WalkStep walk={leg} isRunning={isDash && i === 0} descent={stops && descentOf(stops, legs, i)} />
          ) : (
            <RideStep
              ride={leg}
              readyAt={readyTimes[i]}
              isMorning={board != null && board.shift > 0}
              stopNames={stopNames}
              board={
                board && <RideBoard {...board} journey={journey} leg={i} known={leg === first ? live : null} />
              }
            >
              {live && leg === first && <LiveStatus live={live} stopNames={stopNames} onShow={board?.onShow ?? (() => {})} />}
            </RideStep>
          )}
        </li>
      ))}
      <li className="end home">
        <Time at={journey.arrive} isEstimated={isEstimated} />
        <strong>
          <Icon name="house" /> {home}
        </strong>
      </li>
    </ol>
  );
}

/** 땅에서 지하철을 타러 가는 구간이면 승강장까지 드는 시간과 깊이. 역 안에서 갈아타거나 버스를 타러 가면 null */
function descentOf(stops: Stops, legs: Journey["legs"], i: number): Descent | null {
  const [before, next] = [legs[i - 1], legs[i + 1]];
  const isTrain = (leg: Leg | undefined) => leg?.mode === "ride" && leg.line.kind === "지하철";
  if (next?.mode !== "ride" || !isTrain(next) || isTrain(before)) return null;
  const [stop] = next.stops;
  return { seconds: accessSeconds(stops, stop), depth: stops.depths[stop] };
}

interface Descent {
  seconds: number;
  depth: number | null;
}

function Time({ at, isEstimated }: { at: number; isEstimated: boolean }) {
  return (
    <time>
      {formatTime(at)}
      {isEstimated && <small>쯤</small>}
    </time>
  );
}

const minutesOf = (seconds: number) => Math.max(Math.round(seconds / 60), 1);

function WalkStep({ walk, isRunning, descent }: { walk: Walk; isRunning: boolean; descent: Descent | null }) {
  return (
    <p>
      {isRunning ? "뛰기" : "걷기"} {minutesOf(walk.seconds)}분
      {descent && !isRunning && <small> · 승강장까지 {minutesOf(descent.seconds)}분{describeDepth(descent.depth)}</small>}
    </p>
  );
}

function describeDepth(depth: number | null): string {
  if (depth === null) return "";
  return depth < 0 ? "(고가)" : `(지하 ${Math.round(depth)}m)`;
}

/** 이보다 오래 기다려야 하면 알려 준다. */
const LONG_WAIT = 5 * 60;

interface RideStepProps {
  ride: Ride;
  readyAt: number;
  /** 다음 날 첫차를 타는 길인지. 하루 한 번 다니는 차는 첫차이면서 막차라, 여기서는 막차라고 적지 않는다. */
  isMorning: boolean;
  stopNames: readonly string[];
  /** 펼치면 보이는 시간표 */
  board: ReactNode;
  children: ReactNode;
}

function RideStep({ ride, readyAt, isMorning, stopNames, board, children }: RideStepProps) {
  const [isOpen, setIsOpen] = useState(false);
  const wait = ride.depart - readyAt;
  const longest = ride.every ?? (ride.slack > 0 ? wait + ride.slack : 0);
  const nameOf = (stop: number) => shortNameOf(stopNames[stop]);
  return (
    <div style={{ "--line-color": lineColors(ride.line).background } as CSSProperties}>
      <p className="board">
        <Time at={ride.depart} isEstimated={ride.estimated && !ride.wait} />
        <strong>{nameOf(ride.stops[0])}</strong>
      </p>
      <p className="line">
        <LineBadge line={ride.line} /> {nameOf(ride.towards)} 방면{ride.isLast && !isMorning && <em>막차</em>}
      </p>
      <p className="detail">
        {longest >= LONG_WAIT
          ? `길면 ${formatDuration(longest)} 기다려요 · `
          : wait >= LONG_WAIT && `${formatDuration(wait)} 기다려요 · `}
        {ride.stops.length - 1}개 {ride.line.kind === "지하철" ? "역" : "정류장"}
      </p>
      {children}
      {board && (
        <button type="button" className="board-button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
          시간표{!children && "와 지금 위치"}
        </button>
      )}
      {isOpen && board}
      <p className="alight">
        <Time at={ride.arrive} isEstimated={ride.estimated} />
        {nameOf(ride.stops.at(-1)!)}
      </p>
    </div>
  );
}
