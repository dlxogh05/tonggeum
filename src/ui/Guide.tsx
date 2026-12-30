import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useLive } from "../app/useLive.ts";
import type { Journey, Ride } from "../engine/journey.ts";
import { BRISK_WALK, chase, MARGIN, reachOf, RUNNING_PACE, SLOWEST, waitAt, type Chase, type Signal } from "../guide/chase.ts";
import { paceOf, speedNow, speedOverall, type Fix } from "../guide/pace.ts";
import { stagesOf, stopsLeft, targetOf, type Stage, type Target } from "../guide/stages.ts";
import { useAwake } from "../guide/useAwake.ts";
import { useSignal } from "../guide/useSignal.ts";
import { isAround, useWalk, type Guidance } from "../guide/useWalk.ts";
import { useWhereabouts, type Whereabouts } from "../guide/useWhereabouts.ts";
import { distance, formatMeters, toLatLon, type Point } from "../network/geo.ts";
import { accessSeconds, pointOf, SIGNAL_WAIT, strollSeconds, WALKING_SPEED, walkMeters, type Stops, type Stroll } from "../network/network.ts";
import { shortNameOf } from "../places/gazetteer.ts";
import { formatClock, formatDuration, formatPace, formatTime, hours } from "../plan/clock.ts";
import type { Home } from "../plan/plan.ts";
import type { Turn } from "../streets/walk.ts";
import "./Guide.css";
import { Icon } from "./Icon.tsx";
import { LineBadge } from "./LineBadge.tsx";
import { lineColors } from "./lines.ts";
import type { Option } from "./PlaceCard.tsx";
import { StreetMap } from "./StreetMap.tsx";
import { useTonight } from "./useTonight.ts";

interface Props {
  journey: Journey;
  place: Point;
  home: Home;
  stops: Stops;
  /** 1km를 뛰는 데 걸리는 시간(초) */
  pace: number;
  /** 뛰는 동안 잰 페이스를 다음에도 쓰게 남긴다. */
  onMeasure(pace: number): void;
  /** 지금 있는 곳에서 길을 다시 찾는다. */
  onRestart(place: Point): void;
  onClose(): void;
}

/** 이만큼은 이어서 뛰어야 내 페이스로 친다. */
const MEASURE_SECONDS = 45;

/** 나서서 집에 닿을 때까지 한 단계씩. 뛰면서 흘끗 봐도 알게 크게 적는다. */
export function Guide({ journey, place, home, stops, pace, onMeasure, onRestart, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const { time } = useTonight(500);
  const whereabouts = useWhereabouts();
  useAwake();
  useEffect(() => dialog.current!.showModal(), []);

  const { fixes } = whereabouts;
  const fastest = useRef<number | null>(null);
  useEffect(() => {
    const last = fixes.at(-1);
    if (!last || last.at - fixes[0].at < MEASURE_SECONDS) return;
    const measured = paceOf(speedOverall(fixes, last.at));
    if (measured && measured < RUNNING_PACE) fastest.current = Math.min(fastest.current ?? Infinity, Math.round(measured));
  }, [fixes]);
  const finish = (then: () => void) => {
    if (fastest.current) onMeasure(fastest.current);
    then();
  };

  const stages = useMemo(() => stagesOf(journey), [journey]);
  const stage = stages[step];
  const before = stages[step - 1];
  const me = fixes.at(-1)?.place ?? null;
  // 걸어서 나서는 곳. 처음이 아니면 앞 차에서 내린 정류장이다.
  const start = before?.kind === "ride" ? before.ride.stops.at(-1)! : place;
  const next = () => (step < stages.length - 1 ? setStep(step + 1) : finish(onClose));
  const shared = { stops, time, whereabouts, onNext: next };
  return (
    <dialog ref={dialog} className="guide" aria-label="길안내" onClose={() => finish(onClose)}>
      <header>
        <ol aria-label={`${stages.length}단계 가운데 ${step + 1}번째`}>
          {stages.map((_, i) => (
            <li key={i} data-done={i <= step || undefined} />
          ))}
        </ol>
        <button type="button" className="icon-button" aria-label="길안내 끝내기" onClick={() => dialog.current!.close()}>
          <Icon name="close" />
        </button>
      </header>
      {stage.kind === "board" && (
        <Boarding
          key={step}
          {...shared}
          stage={stage}
          pace={pace}
          start={start}
          isFirst={step === 0}
          isInside={before?.kind === "ride" && isTrain(before.ride) && stage.kind === "board" && isTrain(stage.ride)}
          onRestart={me && (() => finish(() => onRestart(me)))}
        />
      )}
      {stage.kind === "ride" && <Riding key={step} {...shared} ride={stage.ride} me={me} />}
      {stage.kind === "home" && <Homeward {...shared} home={home} seconds={stage.seconds} start={start} />}
      {step > 0 && (
        <button type="button" className="text-button" onClick={() => setStep(step - 1)}>
          앞 단계로
        </button>
      )}
    </dialog>
  );
}

const isTrain = ({ line }: Ride) => line.kind === "지하철";

interface StageProps {
  stops: Stops;
  time: number;
  whereabouts: Whereabouts;
  onNext(): void;
}

interface BoardingProps extends StageProps {
  stage: Extract<Stage, { kind: "board" }>;
  pace: number;
  /** 나서기로 한 곳이나 앞 차에서 내린 정류장 */
  start: number | Point;
  isFirst: boolean;
  /** 역 안에서 갈아타는지. 바깥 길을 찾지 않는다. */
  isInside: boolean;
  onRestart: (() => void) | null;
}

/** 역까지 이만큼 남기고 위치가 끊기면 땅속으로 들어간 것으로 본다. */
const STATION_REACH = 250;
const SILENT = 10;

/** 차를 잡으러 가는 단계 */
function Boarding({ stage, stops, time, whereabouts, pace, start, isFirst, isInside, onNext, onRestart }: BoardingProps) {
  const { ride, onward } = stage;
  const [stop] = ride.stops;
  const { fixes, problem } = whereabouts;
  const last = fixes.at(-1);
  const [from, goal] = [pointOf(stops, start), pointOf(stops, stop)];
  const here = last && isAround(last.place, [from, goal]) ? last : undefined;
  const name = shortNameOf(stops.names[stop]);
  const isStation = isTrain(ride);
  const overall = speedOverall(fixes, time);
  const options = useMemo<Option[]>(() => [{ kind: "last", journey: onward }], [onward]);
  const [live] = useLive(options, { stops, now: time, watched: "last", within: isStation ? hours(1) : Infinity });

  const guidance = useWalk(here, start, isInside ? null : stop, stops);
  const { meters, access, isUnder } = leftTo(stops, stop, { here, guidance, speed: overall, time });
  const signals = isUnder || !guidance ? 0 : aheadOf(guidance).signals;
  const signal = useSignal(here && !isUnder ? guidance : null, time);
  const waiting = signals === 0 ? 0 : waitAhead(guidance!, signal, overall) + (signals - 1) * SIGNAL_WAIT;
  const situation = { now: time, meters: meters ?? 0, access, waiting, speed: overall, pace };
  const reach = reachOf(situation);
  // 내 자리를 모르면 지금 나서는 것으로 보고 탈 차를 고른다.
  const wholeWalk = guidance ? aheadOf(guidance) : { meters: walkMeters(stops, start, stop), signals: 0 };
  const planned = isInside ? time : time + accessSeconds(stops, start) + strollSeconds(wholeWalk) + access;
  const [target, following] = targetOf(ride, live, here ? reach : { steady: planned, running: planned });
  const isGone = live?.isGone && !target?.seen;
  const arrival = isGone ? null : (target?.arrival ?? null);
  const state = here && arrival !== null ? chase(situation, arrival) : null;
  const isMissed = isGone || state?.verdict === "missed";
  const isElsewhere = isFirst && last !== undefined && !here;
  const exit = guidance?.going.walk.id;
  const goalName = exit ? `${exit}번 출구` : isStation ? "역" : "정류장";
  const hasMap = guidance !== null && !isUnder;

  return (
    <section
      className="stage"
      data-map={hasMap || undefined}
      data-verdict={isGone ? "missed" : state?.verdict}
      style={{ "--line-color": lineColors(ride.line).background } as CSSProperties}
    >
      <h2>
        <LineBadge line={ride.line} /> {name}
        <small>{shortNameOf(stops.names[ride.towards])} 방면</small>
      </h2>

      {hasMap && (
        <StreetMap
          key={here ? "here" : "plan"}
          guidance={guidance}
          me={here?.place ?? null}
          goal={{ place: guidance.going.walk.path.at(-1)!, isHome: false, name: goalName }}
          signal={signal}
        />
      )}

      <Until arrival={arrival} time={time} label={`${isStation ? "열차" : "버스"}가 오기까지`} isGone={isGone} every={ride.every}>
        {!isGone && <Basis target={target} ride={ride} />}
      </Until>

      {state && <Race me={reach.steady - time} vehicle={arrival! - time} isTrain={isStation} />}
      <p className="advice" role="status">
        {isGone ? (
          <strong>막차가 지나간 뒤예요</strong>
        ) : state ? (
          adviseOn(state, pace)
        ) : here ? (
          <>타는 곳에 닿으면 길어도 {formatDuration(ride.every!)} 안에 와요</>
        ) : (
          <>{formatTime(onward.leave)}에는 나서야 해요</>
        )}
      </p>
      {!here && <p className="following">{describeUnknown(problem, isElsewhere ? distance(last.place, from) : null)}</p>}
      {state && (state.verdict === "run" || isMissed) && !target!.isLast && (
        <p className="following">{describeNext(following && following.arrival - time, ride)}</p>
      )}

      {here && (
        <dl>
          <div>
            <dt>지금 페이스</dt>
            <dd>{isUnder ? "땅속" : describePace(speedNow(fixes, time))}</dd>
          </div>
          <div>
            <dt>이만큼이면 타요</dt>
            <dd>{state && !isMissed ? describeNeeded(state.needed) : "–"}</dd>
          </div>
          <div>
            <dt>
              {goalName}까지{signals > 0 && ` (신호등 ${signals}개)`}
            </dt>
            <dd>{formatMeters(meters!)}</dd>
          </div>
          {isStation && (
            <div>
              <dt>승강장까지{describeDepth(stops.depths[stop])}</dt>
              <dd>{formatClock(access)}</dd>
            </div>
          )}
        </dl>
      )}

      <footer>
        {(isElsewhere || isMissed) && onRestart ? (
          <>
            <button type="button" className="pill-button" onClick={onRestart}>
              지금 있는 곳에서 다시 찾기
            </button>
            <button type="button" className="quiet-button" onClick={onNext}>
              탔어요
            </button>
          </>
        ) : (
          <>
            <button type="button" className="pill-button" onClick={onNext}>
              탔어요
            </button>
            <MapLink from={here?.place ?? from} to={goal} name={name} />
          </>
        )}
      </footer>
    </section>
  );
}

interface Leaving {
  here: Fix | undefined;
  guidance: Guidance | null;
  speed: number | null;
  time: number;
}

/** 타는 곳까지 남은 거리와, 땅에서 승강장까지 남은 시간. 땅속에서 위치가 끊기면 가던 대로 가고 있다고 본다. */
function leftTo(stops: Stops, stop: number, { here, guidance, speed, time }: Leaving) {
  const access = accessSeconds(stops, stop);
  if (!here) return { meters: null, access, isUnder: false };
  const meters = guidance?.going.progress.left ?? walkMeters(stops, here.place, stop);
  const silent = time - here.at;
  if (access === 0 || meters > STATION_REACH || silent < SILENT) return { meters, access, isUnder: false };
  const going = Math.max(speed ?? 1, 1);
  const walked = Math.min(silent * going, meters);
  return { meters: meters - walked, access: Math.max(access - (silent - walked / going), 0), isUnder: true };
}

/** 앞으로 걸을 길 */
const aheadOf = ({ going: { progress } }: Guidance): Stroll => ({
  meters: progress.left,
  signals: progress.ahead.filter(hasSignal).length
});

const hasSignal = ({ over }: Turn) => over === "신호등 횡단보도";

/** 가던 빠르기로 가면 다음 신호등에서 기다릴 시간. 느리게 왔어도 건널 때는 걷는 빠르기로 건넌다. */
function waitAhead({ going: { progress } }: Guidance, signal: Signal | null, speed: number | null): number {
  const next = progress.ahead.find(hasSignal)!;
  const going = Math.max(speed ?? WALKING_SPEED, SLOWEST);
  return waitAt(signal, Math.max(next.at - progress.at, 0) / going, (next.end! - next.at) / Math.max(going, WALKING_SPEED));
}

function adviseOn({ verdict, spare, needed }: Chase, pace: number): ReactNode {
  if (verdict === "easy") return <>지금처럼 가면 <strong>{formatDuration(spare)}</strong> 남아요</>;
  if (verdict === "hurry") return spare >= 0 ? <>빠듯해요. 멈추지 말고 가요</> : <strong>빨리 걸어야 타요</strong>;
  if (verdict === "run" && spare >= MARGIN) return <strong>이대로 뛰면 타요</strong>;
  if (verdict === "run") return <strong>{needed < pace ? "힘껏 뛰어야 타요" : "뛰면 타요"}</strong>;
  return <strong>뛰어도 이 차는 놓쳐요</strong>;
}

/** 길을 따라가지 못하는 까닭. away는 나서기로 한 곳에서 떨어진 거리(m) */
function describeUnknown(problem: Whereabouts["problem"], away: number | null): string {
  if (away !== null) return `나서기로 한 곳에서 ${formatMeters(away)} 떨어져 있어요.`;
  if (problem === "denied") return "브라우저에서 위치를 허용하면 내 자리를 따라가요.";
  if (problem === "unavailable") return "위치가 잡히지 않아요. 하늘이 보이는 곳에서 다시 잡혀요.";
  return "위치를 찾는 중이에요.";
}

/** 놓쳐도 되는지. 배차간격만 아는 차는 간격을 끝까지 기다린 것으로 센다. */
function describeNext(left: number | null, { every }: Ride): string | null {
  if (left !== null) return `놓쳐도 ${formatClock(left)} 뒤에 다음 차가 와요.`;
  return every ? `놓쳐도 길면 ${formatDuration(every)} 안에 다음 차가 와요.` : null;
}

const describePace = (speed: number | null) => (speed === null ? "재는 중" : speed === 0 ? "멈춤" : formatPace(paceOf(speed)!));
const describeNeeded = (needed: number) => (needed > BRISK_WALK * 2 ? "천천히" : formatPace(needed));
const describeDepth = (depth: number | null) =>
  depth === null ? "" : depth < 0 ? " (고가)" : ` (지하 ${Math.round(depth)}m)`;

interface UntilProps {
  arrival: number | null;
  time: number;
  label: string;
  isGone?: boolean;
  every?: number;
  children: ReactNode;
}

/** 차가 올 때까지 남은 시간. 화면에서 가장 크다. */
function Until({ arrival, time, label, isGone, every, children }: UntilProps) {
  const left = arrival === null ? null : arrival - time;
  return (
    <div className="until">
      <p>{label}</p>
      <p className="clock" role="timer" data-long={(left !== null && left >= hours(1)) || undefined}>
        {isGone ? "끝" : left === null ? `${formatDuration(every ?? 0)}마다` : left > 0 ? formatClock(left) : left > -30 ? "지금" : "지나감"}
      </p>
      {children}
    </div>
  );
}

/** 그 시각을 어떻게 아는지 */
function Basis({ target, ride }: { target: Target | null; ride: Ride }) {
  if (!target) return <p className="basis">배차간격만 알려진 노선이에요</p>;
  const { arrival, seen, isLast } = target;
  const unit = ride.line.kind === "지하철" ? "역" : "정류장";
  return (
    <p className="basis">
      {seen ? (
        <>
          <b>실시간</b> {seen.ahead.length === 0 ? "들어오는 중" : `${seen.ahead.length}${unit} 전`}
        </>
      ) : (
        <>
          {ride.slack > 0 ? "이르면" : "시각표"} {formatTime(arrival)}
        </>
      )}
      {isLast && <em>막차</em>}
    </p>
  );
}

/** 나와 차가 닿기까지 남은 시간(초). 막대가 짧은 쪽이 먼저 닿는다. */
function Race({ me, vehicle, isTrain }: { me: number; vehicle: number; isTrain: boolean }) {
  const lanes = [
    { name: "나", left: Math.max(me, 0) },
    { name: isTrain ? "열차" : "버스", left: Math.max(vehicle, 0) }
  ];
  const longest = Math.max(...lanes.map(({ left }) => left), 1);
  return (
    <ul className="race" aria-label="닿기까지">
      {lanes.map(({ name, left }) => (
        <li key={name} style={{ "--share": left / longest } as CSSProperties}>
          <span>{name}</span>
          <i />
          <span>{formatClock(left)}</span>
        </li>
      ))}
    </ul>
  );
}

/** 타고 가는 단계 */
function Riding({ ride, me, stops, time, onNext }: StageProps & { ride: Ride; me: Point | null }) {
  const left = me && stopsLeft(ride, stops, me);
  const unit = ride.line.kind === "지하철" ? "역" : "정류장";
  return (
    <section className="stage" style={{ "--line-color": lineColors(ride.line).background } as CSSProperties}>
      <h2>
        <LineBadge line={ride.line} /> {shortNameOf(stops.names[ride.stops.at(-1)!])}
        <small>에서 내려요</small>
      </h2>
      <Until arrival={ride.arrive} time={time} label="내리기까지">
        <p className="basis">
          {formatTime(ride.arrive)} 도착 예정
        </p>
      </Until>
      <p className="advice" role="status">
        {left === null ? `모두 ${ride.stops.length - 1}${unit}이에요` : left <= 1 ? <strong>이번에 내려요</strong> : `${left}${unit} 남았어요`}
      </p>
      <footer>
        <button type="button" className="pill-button" onClick={onNext}>
          내렸어요
        </button>
      </footer>
    </section>
  );
}

interface HomewardProps extends StageProps {
  home: Home;
  /** 찾아 둔 길에서 집까지 걷는 시간 */
  seconds: number;
  /** 마지막 차에서 내린 정류장. 차를 타지 않으면 나서는 곳 */
  start: number | Point;
}

/** 내려서 집까지 걷는 단계 */
function Homeward({ home, seconds, start, stops, time, whereabouts, onNext }: HomewardProps) {
  const { fixes } = whereabouts;
  const last = fixes.at(-1);
  const from = pointOf(stops, start);
  const here = last && isAround(last.place, [from, home.place]) ? last : undefined;
  const guidance = useWalk(here, start, home.place, stops);
  const signal = useSignal(here ? guidance : null, time);
  const meters = guidance?.going.progress.left ?? walkMeters(stops, here?.place ?? from, home.place);
  // 아직 차에서 내리지 않았거나 위치가 옛것이면 찾아 둔 길의 시간을 쓴다.
  const left = here ? meters / Math.max(speedOverall(fixes, time) ?? WALKING_SPEED, SLOWEST) : seconds;
  return (
    <section className="stage" data-map={guidance !== null || undefined} data-verdict="easy">
      <h2>
        <Icon name="house" /> {home.name}
      </h2>
      {guidance && (
        <StreetMap
          key={here ? "here" : "plan"}
          guidance={guidance}
          me={here?.place ?? null}
          goal={{ place: home.place, isHome: true, name: home.name }}
          signal={signal}
        />
      )}
      <div className="until">
        <p>집까지</p>
        <p className="clock">{formatDuration(Math.max(left, 60))}</p>
        <p className="basis">{formatTime(time + left)}에 도착해요</p>
      </div>
      <p className="advice">{here ? `${formatMeters(meters)} 남았어요` : `내려서 ${formatMeters(meters)} 걸어요`}</p>
      <footer>
        <button type="button" className="pill-button" onClick={onNext}>
          집에 왔어요
        </button>
        <MapLink from={here?.place ?? from} to={home.place} name={home.name} />
      </footer>
    </section>
  );
}

/** 가게 이름까지 봐야 할 때는 카카오맵을 연다. */
function MapLink({ from, to, name }: { from: Point; to: Point; name: string }) {
  const at = (label: string, place: Point) => {
    const { lat, lon } = toLatLon(place);
    return `${encodeURIComponent(label)},${lat.toFixed(5)},${lon.toFixed(5)}`;
  };
  return (
    <a
      className="quiet-button"
      href={`https://map.kakao.com/link/by/walk/${at("지금 있는 곳", from)}/${at(name, to)}`}
      target="_blank"
      rel="noreferrer"
    >
      카카오맵
    </a>
  );
}
