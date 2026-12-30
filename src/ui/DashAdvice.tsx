import type { Journey } from "../engine/journey.ts";
import { formatMeters, type Point } from "../network/geo.ts";
import { walkMeters, type Stops } from "../network/network.ts";
import { shortNameOf } from "../places/gazetteer.ts";
import { formatDuration, formatPace, formatSeconds } from "../plan/clock.ts";
import { useTonight } from "./useTonight.ts";

interface Props {
  dash: Journey;
  /** 걸어서 탈 수 있는 막차 길 */
  latest: Journey | undefined;
  place: Point;
  stops: Stops;
  now: number | null;
  /** 1km를 몇 초에 뛰는지 */
  pace: number;
  measuredPace: number | null;
  onChangePace(pace: number): void;
}

/** 페이스를 모르는 사람도 고를 수 있게 말로 적는다. 시속 6.7km, 8km, 10km다. */
const PACES = [
  { name: "빠른 걸음", pace: 9 * 60 },
  { name: "가볍게 뛰기", pace: 7.5 * 60 },
  { name: "힘껏 뛰기", pace: 6 * 60 }
];
/** 1km를 이만큼 천천히 가도 되면 뛸 것까지는 없다. */
const BRISK_WALK = 10 * 60;
/** 역 이름으로 고른 곳처럼 이보다 가까우면 이미 역에 있는 것이다. 승강장까지만 뛴다. */
const AT_STATION = 50;

/** 첫 차까지 얼마나 빨리 뛰어야 하는지 */
export function DashAdvice({ dash, latest, place, stops, now, pace, measuredPace, onChangePace }: Props) {
  const { time } = useTonight(1000);
  const [run, ride] = dash.legs;
  if (run.mode !== "walk" || ride?.mode !== "ride") return null;

  const stop = ride.stops[0];
  const meters = run.meters ?? walkMeters(stops, place, stop);
  const isAtStation = stop < stops.stationLines.length && meters < AT_STATION;
  const goal = `${shortNameOf(stops.names[stop])}까지 ${formatMeters(meters)}`;
  const dashing = isAtStation ? "승강장까지 뛰면" : `${goal}를 뛰면`;
  const isLate = now !== null && (!latest || time > latest.leave);
  // 내 페이스로 뛰면 run.seconds가 걸린다. 그보다 남는 시간만큼 천천히 뛰어도 된다.
  const needed = pace + (ride.depart - time - run.seconds) / (meters / 1000);
  const hurrying = needed < BRISK_WALK ? `1km를 ${formatSeconds(needed)}에 뛰면` : "빨리 걸으면";
  return (
    <>
      <p className="reason">
        {isLate
          ? `${isAtStation ? dashing : `${goal}. ${hurrying}`} 탈 수 있어요.`
          : `${dashing} ${latest ? `${formatDuration(dash.leave - latest.leave)} 더 있을 수 있어요` : "탈 수 있어요"}.`}
      </p>
      {!isAtStation && (
        <ul className="paces" aria-label="뛰는 빠르기">
          {[...PACES, ...(measuredPace ? [{ name: "잰 페이스", pace: measuredPace }] : [])].map((each) => (
            <li key={each.name}>
              <button type="button" aria-pressed={each.pace === pace} onClick={() => onChangePace(each.pace)}>
                {each.name}
                <small>1km {formatPace(each.pace)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
