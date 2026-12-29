import type { CSSProperties, ReactNode } from "react";
import type { Journey, Ride, Walk } from "../engine/journey.ts";
import { firstRide, type Live } from "../live/approaching.ts";
import { shortNameOf } from "../places/gazetteer.ts";
import { formatDuration, formatTime } from "../plan/clock.ts";
import { Icon } from "./Icon.tsx";
import { LineBadge } from "./LineBadge.tsx";
import { lineColors } from "./lines.ts";
import { LiveStatus } from "./LiveStatus.tsx";
import "./JourneySteps.css";

interface Props {
  journey: Journey;
  from: string;
  /** 집까지 못 가는 길이면 null */
  home: string | null;
  /** 첫 차까지 뛰어가는 길인지 */
  isDash?: boolean;
  /** 정류장 이름 */
  stopNames: readonly string[];
  /** 처음 탈 차가 지금 어디쯤 있는지 */
  live?: Live | null;
  onShowLive?(): void;
  /** 있으면 나설 시간을 달력에 넣는 단추를 보인다. */
  onRemind?(): void;
}

/** 나서서 집에 닿을 때까지 */
export function JourneySteps(props: Props) {
  const { journey, from, home, isDash = false, stopNames, live, onShowLive, onRemind } = props;
  const isEstimated = journey.legs.some((leg) => leg.mode === "ride" && leg.estimated);
  const readyTimes = readyTimesOf(journey);
  const first = firstRide(journey);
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
      {journey.legs.map((leg, i) => (
        <li key={i} className={leg.mode}>
          {leg.mode === "walk" ? (
            <WalkStep walk={leg} isRunning={isDash && i === 0} />
          ) : (
            <RideStep ride={leg} readyAt={readyTimes[i]} stopNames={stopNames}>
              {live && leg === first && <LiveStatus live={live} onShow={onShowLive!} />}
            </RideStep>
          )}
        </li>
      ))}
      {home !== null && (
        <li className="end home">
          <Time at={journey.arrive} isEstimated={isEstimated} />
          <strong>
            <Icon name="house" /> {home}
          </strong>
        </li>
      )}
    </ol>
  );
}

/** 구간마다 언제 그 앞에 와 있는지 */
function readyTimesOf({ leave, legs }: Journey): number[] {
  let time = leave;
  return legs.map((leg) => {
    const ready = time;
    time = leg.mode === "walk" ? time + leg.seconds : leg.arrive;
    return ready;
  });
}

function Time({ at, isEstimated }: { at: number; isEstimated: boolean }) {
  return (
    <time>
      {formatTime(at)}
      {isEstimated && <small>쯤</small>}
    </time>
  );
}

function WalkStep({ walk, isRunning }: { walk: Walk; isRunning: boolean }) {
  return (
    <p>
      {isRunning ? "뛰기" : "걷기"} {Math.max(Math.round(walk.seconds / 60), 1)}분
    </p>
  );
}

/** 이보다 오래 기다려야 하면 알려 준다. */
const LONG_WAIT = 5 * 60;

interface RideStepProps {
  ride: Ride;
  readyAt: number;
  stopNames: readonly string[];
  children: ReactNode;
}

function RideStep({ ride, readyAt, stopNames, children }: RideStepProps) {
  const wait = ride.depart - readyAt;
  const longest = ride.wait ?? (ride.slack > 0 ? wait + ride.slack : 0);
  const nameOf = (stop: number) => shortNameOf(stopNames[stop]);
  return (
    <div style={{ "--line-color": lineColors(ride.line).background } as CSSProperties}>
      <p className="board">
        <Time at={ride.depart} isEstimated={ride.estimated && !ride.wait} />
        <strong>{nameOf(ride.stops[0])}</strong>
      </p>
      <p className="line">
        <LineBadge line={ride.line} /> {nameOf(ride.towards)} 방면{ride.isLast && <em>막차</em>}
      </p>
      <p className="detail">
        {longest >= LONG_WAIT
          ? `길면 ${formatDuration(longest)} 기다려요 · `
          : wait >= LONG_WAIT && `${formatDuration(wait)} 기다려요 · `}
        {ride.stops.length - 1}개 {ride.line.kind === "지하철" ? "역" : "정류장"}
      </p>
      {children}
      <p className="alight">
        <Time at={ride.arrive} isEstimated={ride.estimated} />
        {nameOf(ride.stops.at(-1)!)}
      </p>
    </div>
  );
}
