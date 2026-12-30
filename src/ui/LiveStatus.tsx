import type { CSSProperties } from "react";
import { canCatch, type Approaching, type Live } from "../live/approaching.ts";
import { formatDuration } from "../plan/clock.ts";
import { Icon } from "./Icon.tsx";
import { shortNameOf } from "../places/gazetteer.ts";
import "./LiveStatus.css";
import { useTonight } from "./useTonight.ts";

interface Props {
  live: Live;
  /** 정류장 이름 */
  stopNames: readonly string[];
  /** 지도에서 보여 준다. */
  onShow(): void;
}

/** 탈 차가 지금 어디쯤 왔는지 */
export function LiveStatus({ live: { ride, walk, vehicles, mine, isGone }, stopNames, onShow }: Props) {
  const { time } = useTonight(5000);
  const shown = mine ?? vehicles[0];
  if (!shown) return isGone && <p className="live-status">오늘은 운행이 끝났어요</p>;

  const unit = ride.line.kind === "지하철" ? "역" : "정류장";
  const away = shown.ahead.length === 0 ? "들어오는 중" : `${shown.ahead.length}${unit} 전`;
  const until = shown.arrival === null ? null : shown.arrival - time;
  const next = mine && vehicles.find(({ arrival }) => arrival !== null && arrival > mine.arrival!);
  return (
    <button type="button" className="live-status" onClick={onShow}>
      <span>
        {until === null ? (
          <>
            <strong>{away}</strong>에서 오고 있어요
          </>
        ) : shown === mine || canCatch(shown, time + walk) ? (
          <>
            {shown !== mine && "앞차 "}
            <strong>{until < 60 ? "곧 도착" : `${formatDuration(until)} 뒤`}</strong> · {away}
          </>
        ) : (
          <>
            <strong>{until < 60 ? "곧" : `${formatDuration(until)} 뒤`}</strong> 오는 차는 걸어가면 놓쳐요
          </>
        )}
        {shown.isLast && <em> 막차</em>}
        {next && <small>다음 차 {formatDuration(next.arrival! - time)} 뒤</small>}
        {!mine && ride.isLast && vehicles.length === 1 && <small>뒤에 오는 차는 아직 안 보여요</small>}
      </span>
      <Icon name="locate" />
      <Track shown={shown} vehicles={vehicles} here={ride.stops[0]} stopNames={stopNames} />
    </button>
  );
}

/** 타는 곳 앞으로 이만큼의 정류장을 그린다. */
const TRACK_STOPS = 6;

interface TrackProps extends Pick<Live, "vehicles"> {
  shown: Approaching;
  /** 타는 곳 */
  here: number;
  stopNames: readonly string[];
}

/** 타는 곳까지 남은 정류장과, 그 사이에 있는 차 */
function Track({ shown, vehicles, here, stopNames }: TrackProps) {
  const nameOf = (stop: number) => shortNameOf(stopNames[stop] ?? "");
  const isFar = shown.ahead.length > TRACK_STOPS;
  return (
    <span className="track">
      <span className="rail" data-far={isFar || undefined}>
        {Array.from({ length: TRACK_STOPS + 1 }, (_, i) => (
          <i key={i} style={{ "--at": i / TRACK_STOPS } as CSSProperties} />
        ))}
        {vehicles
          .filter((vehicle) => vehicle === shown || vehicle.ahead.length <= TRACK_STOPS)
          .map((vehicle) => (
            <b
              key={vehicle.id}
              data-shown={vehicle === shown || undefined}
              style={{ "--at": 1 - Math.min(vehicle.ahead.length / TRACK_STOPS, 1) } as CSSProperties}
            />
          ))}
      </span>
      <span className="ends">
        <span>
          {isFar && "… "}
          {nameOf(shown.at)}
        </span>
        <span>{nameOf(here)}</span>
      </span>
    </span>
  );
}
