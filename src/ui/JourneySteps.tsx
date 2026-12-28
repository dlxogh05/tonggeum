import type { CSSProperties } from "react";
import type { Journey, Ride, Walk } from "../engine/journey.ts";
import { shortNameOf } from "../places/gazetteer.ts";
import { formatTime } from "../plan/clock.ts";
import { Icon } from "./Icon.tsx";
import { LineBadge } from "./LineBadge.tsx";
import { lineColors } from "./lines.ts";
import "./JourneySteps.css";

interface Props {
  journey: Journey;
  from: string;
  home: string;
  /** 정류장 이름 */
  stopNames: readonly string[];
  /** 있으면 나설 시간을 달력에 넣는 단추를 보인다. */
  onRemind?(): void;
}

/** 나서서 집에 닿을 때까지 */
export function JourneySteps({ journey, from, home, stopNames, onRemind }: Props) {
  const isEstimated = journey.legs.some((leg) => leg.mode === "ride" && leg.estimated);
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
          {leg.mode === "walk" ? <WalkStep walk={leg} /> : <RideStep ride={leg} stopNames={stopNames} />}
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

function Time({ at, isEstimated }: { at: number; isEstimated: boolean }) {
  return (
    <time>
      {formatTime(at)}
      {isEstimated && <small>쯤</small>}
    </time>
  );
}

function WalkStep({ walk }: { walk: Walk }) {
  return <p>걷기 {Math.max(Math.round(walk.seconds / 60), 1)}분</p>;
}

function RideStep({ ride, stopNames }: { ride: Ride; stopNames: readonly string[] }) {
  const nameOf = (stop: number) => shortNameOf(stopNames[stop]);
  return (
    <div style={{ "--line-color": lineColors(ride.line).background } as CSSProperties}>
      <p className="board">
        <time>{formatTime(ride.depart)}</time>
        <strong>{nameOf(ride.stops[0])}</strong>
      </p>
      <p className="line">
        <LineBadge line={ride.line} /> {nameOf(ride.towards)} 방면{ride.isLast && <em>막차</em>}
      </p>
      <p className="detail">
        {ride.wait ? `길면 ${Math.round(ride.wait / 60)}분 기다려요 · ` : ""}
        {ride.stops.length - 1}개 {ride.line.kind === "지하철" ? "역" : "정류장"}
      </p>
      <p className="alight">
        <Time at={ride.arrive} isEstimated={ride.estimated} />
        {nameOf(ride.stops.at(-1)!)}
      </p>
    </div>
  );
}
