import type { Journey } from "../engine/journey.ts";
import type { Live } from "../live/approaching.ts";
import { glowOf } from "../map/glow.ts";
import type { Point } from "../network/geo.ts";
import type { Stops } from "../network/network.ts";
import { shortNameOf } from "../places/gazetteer.ts";
import { DAWN, formatDuration, formatTime, hours } from "../plan/clock.ts";
import { describeEasy, describeHard, describeTransfers, describeWait, isSameRides, ridesOf, walkOf } from "../plan/compare.ts";
import { partingOf } from "../plan/parting.ts";
import type { Home } from "../plan/plan.ts";
import { REMIND_MINUTES } from "../share/calendar.ts";
import type { Ways } from "../worker/messages.ts";
import { Countdown } from "./Countdown.tsx";
import { DashAdvice } from "./DashAdvice.tsx";
import { Icon } from "./Icon.tsx";
import { JourneyBar } from "./JourneyBar.tsx";
import { JourneySteps } from "./JourneySteps.tsx";
import { LineBadge } from "./LineBadge.tsx";
import type { BoardSource } from "./RideBoard.tsx";
import { Stepper } from "./Stepper.tsx";
import "./PlaceCard.css";

/** 집에 가는 네 가지 방법 */
export type WayName = "now" | "easy" | "last" | "rescue";

/** 한 방법에서 고를 수 있는 길. 비상일 때는 뛰거나, 남은 차나 심야버스나 첫차를 탄다. */
export interface Option {
  kind: "now" | "easy" | "last" | "dash" | "next" | "overnight" | "first";
  journey: Journey;
  /** 처음 탈 차가 지금 어디쯤 있는지. 모르면 null */
  live?: Live | null;
  /** 시각표와 달리 첫 차가 먼저 가 버리거나, 늦어서 갈아탈 차를 놓치는지 */
  isBroken?: boolean;
  /** 처음 타는 버스가 다른 길. 그 버스가 먼저 데려다줄 때만 보인다. */
  isSpare?: boolean;
}

export interface Choice {
  /** 여러 집 가운데 펼친 집 */
  home: number;
  /** 고르지 않았으면 막차 길을, 막차가 끊겼으면 비상을 펼친다. */
  way: WayName | null;
  option: number;
}

interface Props {
  name: string;
  /** 지금 있는 곳인지 */
  isHere?: boolean;
  place: Point;
  homes: readonly Home[];
  /** 집마다 돌아가는 길. 아직 찾는 중이면 null */
  everyone: readonly Ways[] | null;
  /** 펼친 집에 가는 방법마다 고를 수 있는 길. 아직 찾는 중이면 null */
  options: Record<WayName, readonly Option[] | null>;
  way: WayName;
  option: Option | null;
  stops: Stops | null;
  /** 시간표와 차 위치를 찾는 데 드는 것. 자료를 받는 중이면 null */
  board: BoardSource | null;
  /** 길을 미리 가 보고 있으면 지나는 구간. 아니면 null */
  previewLeg: number | null;
  /** 길을 미리 가 보기 시작하거나 멈춘다. */
  onPreview(): void;
  /** 길안내를 시작한다. 오늘이 아닌 날을 보고 있으면 없다. */
  onGuide?(option: Option): void;
  /** 지도에 보이는 시각 */
  time: number;
  /** 지금 시각. 오늘이 아닌 날을 보고 있으면 null */
  now: number | null;
  /** 나서 보는 시각. isNow면 지금이다. */
  leave: number;
  isNow: boolean;
  pace: number;
  choice: Choice;
  onChoose(choice: Choice): void;
  /** null이면 지금으로 돌아간다. */
  onChangeLeave(leave: number | null): void;
  /** 길안내를 하며 잰 페이스. 아직 뛴 적이 없으면 null */
  measuredPace: number | null;
  onChangePace(pace: number): void;
  onSetHome?(): void;
  /** 언제 해산할지 친구에게 보낸다. */
  onShare?(): void;
  onRemind(journey: Journey, home: Home): void;
  /** 폰에서 지도를 크게 보려고 카드를 접었는지 */
  isFolded: boolean;
  onFold(): void;
  onClose(): void;
}

/** 지도에서 누른 곳. 언제까지 있을 수 있고 어떻게 돌아가는지 */
export function PlaceCard(props: Props) {
  const { name, isHere, homes, everyone, options, onSetHome, onShare, isFolded, onFold, onClose } = props;
  const last = options.last?.[0];
  const latest = last?.isBroken ? undefined : last?.journey;
  return (
    <article className="place-card" data-group={homes.length > 1 || undefined}>
      <header>
        <h2>
          {isHere && <small>지금 있는 곳</small>} {name}
        </h2>
        {onSetHome && (
          <button type="button" className="pill-button" onClick={onSetHome}>
            <Icon name="house" /> 여기가 내 집
          </button>
        )}
        {onShare && (
          <button type="button" className="icon-button" aria-label="친구에게 보내기" onClick={onShare}>
            <Icon name="send" />
          </button>
        )}
        <button
          type="button"
          className="icon-button fold"
          aria-label={isFolded ? "카드 펼치기" : "지도 크게 보기"}
          onClick={onFold}
        >
          <Icon name={isFolded ? "up" : "down"} />
        </button>
        <button type="button" className="icon-button" aria-label="닫기" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      {everyone === null ? (
        <p className="pending">막차를 찾는 중이에요.</p>
      ) : (
        <>
          {homes.length > 1 && <Everyone {...props} everyone={everyone} />}
          {latest && isWalk(latest) ? <Stroll {...props} journey={latest} /> : <WayPicker {...props} latest={latest} />}
        </>
      )}
    </article>
  );
}

/** 여럿이면 다 같이 언제까지 있을 수 있는지와, 집마다의 막차 */
function Everyone({ everyone, homes, time, choice, now, onChoose }: Props & { everyone: readonly Ways[] }) {
  const parting = partingOf(homes, everyone);
  return (
    <>
      {parting ? (
        <p className="verdict">
          <strong style={{ color: glowOf(parting.until - time) }}>
            <time>{formatTime(parting.until)}</time>까지
          </strong>
          {now !== null && <Countdown until={parting.until} />}
          {parting.overnight > parting.until && <span>심야버스까지 타면 {formatTime(parting.overnight)}까지</span>}
        </p>
      ) : (
        <p className="verdict">집까지 가는 차를 찾지 못한 사람이 있어요.</p>
      )}
      <ul className="homes">
        {homes.map(({ name }, i) => {
          const leave = everyone[i].last[0]?.leave;
          return (
            <li key={`${name}${i}`}>
              <button type="button" aria-pressed={i === choice.home} onClick={() => onChoose({ ...choice, home: i })}>
                {name}
                <span>
                  <time>{leave === undefined ? "못 감" : formatTime(leave)}</time>
                  {homes[i] === parting?.first && " 먼저 일어나요"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Stroll({ name, homes, choice, journey }: Props & { journey: Journey }) {
  return (
    <>
      <p className="verdict">
        <strong>걸어서 {formatDuration(journey.arrive - journey.leave)}</strong>
      </p>
      <JourneySteps journey={journey} from={name} home={homes[choice.home].name} stops={null} />
    </>
  );
}

type WayProps = Props & { latest: Journey | undefined };

const WAYS: readonly WayName[] = ["now", "easy", "last", "rescue"];
const NOT_FOUND: Record<WayName, string> = {
  now: "이때 나서면 집까지 가는 차가 없어요.",
  easy: "여기서 집까지 가는 차를 찾지 못했어요.",
  last: "여기서 집까지 가는 차를 찾지 못했어요.",
  rescue: "여기서 탈 수 있는 차를 찾지 못했어요."
};

function WayPicker(props: WayProps) {
  const { name, homes, options, way, option, stops, choice, now } = props;
  const { onChoose, onRemind, onGuide, onPreview, previewLeg, board } = props;
  const home = homes[choice.home];
  const found = options[way];
  const last = options.last?.[0];
  const isMissed = last !== undefined && (last.live?.isGone || (now !== null && now > last.journey.leave));
  return (
    <>
      <ul className="ways" aria-label="가는 방법">
        {WAYS.map((each) => (
          <li key={each}>
            <WayButton {...props} name={each} onClick={() => onChoose({ ...choice, way: each, option: 0 })} />
          </li>
        ))}
      </ul>

      {found && found.length > 1 && (
        <ul className="options" aria-label="다른 길">
          {found.map((each, i) => (
            <li key={i}>
              <button
                type="button"
                aria-pressed={each === option}
                data-gone={each.isBroken || undefined}
                onClick={() => onChoose({ ...choice, way, option: i })}
              >
                <OptionRow option={each} options={found} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {way === "rescue" && isMissed && option?.kind !== "dash" && (
        <p className="missed">
          {last.live?.isGone ? "막차가 예정보다 일찍 갔어요." : `막차는 ${formatTime(last.journey.leave)}에 끊겼어요.`}
        </p>
      )}
      {option && <Verdict {...props} option={option} />}
      {option && !option.isBroken && <JourneyBar journey={option.journey} />}
      {option && !option.isBroken && (
        <div className="actions">
          {onGuide && (now === null || option.journey.arrive > now) && (
            <button type="button" className="pill-button" onClick={() => onGuide(option)}>
              <Icon name="walk" /> 길안내 시작
            </button>
          )}
          <button type="button" className="quiet-button" onClick={onPreview}>
            <Icon name={previewLeg === null ? "play" : "pause"} /> {previewLeg === null ? "미리 가 보기" : "멈추기"}
          </button>
        </div>
      )}
      {!option && (found ? <p className="verdict">{NOT_FOUND[way]}</p> : <p className="pending">길을 찾는 중이에요.</p>)}
      {way === "now" && <LeaveStepper {...props} />}

      {option && (
        <JourneySteps
          journey={option.journey}
          from={name}
          home={home.name}
          isDash={option.kind === "dash"}
          stops={stops}
          live={option.live}
          board={board}
          activeLeg={previewLeg}
          onRemind={canRemind(option, now) ? () => onRemind(option.journey, home) : undefined}
        />
      )}
    </>
  );
}

/** 오늘 밤에 나설 길이고, 알림이 울릴 때가 아직 지나지 않았는지 */
function canRemind({ kind, journey, isBroken }: Option, now: number | null): boolean {
  if (now === null || isBroken || !["easy", "last", "next", "overnight", "first"].includes(kind)) return false;
  return journey.leave - now > REMIND_MINUTES * 60;
}

/** 방법 하나와, 그렇게 가면 언제까지 나서야 하는지 */
function WayButton(props: WayProps & { name: WayName; onClick(): void }) {
  const { name, everyone, choice, options, way, time, now, leave, isNow, onClick } = props;
  const LABELS: Record<WayName, string> = {
    now: isNow ? "지금 나서면" : `${formatTime(leave)} 출발`,
    easy: "편한 길",
    last: "힘든 길",
    rescue: "비상"
  };
  const found = options[name];
  const first = found?.[0];
  const hard = options.last?.[0];
  const isSameAsHard = name === "easy" && first && hard && isSameRides(first.journey, hard.journey);
  // 비상은 심야버스가 있으면 그 막차까지, 없으면 뛰어서라도 막차를 탈 수 있을 때까지다.
  const overnight = name === "rescue" ? everyone?.[choice.home].overnight : null;
  const isUntil = first && ["easy", "last", "dash"].includes(first.kind);
  const until = overnight?.leave ?? (isUntil ? first.journey.leave : null);
  return (
    <button
      type="button"
      aria-pressed={name === way}
      data-gone={first?.isBroken || (until !== null && now !== null && until < now) || undefined}
      onClick={onClick}
    >
      {LABELS[name]}
      {until !== null ? (
        <span style={{ color: glowOf(until - time) }}>
          <time>{formatTime(until)}</time>까지
        </span>
      ) : first?.kind === "now" && !first.isBroken ? (
        <span>
          <time>{formatTime(first.journey.arrive)}</time> 도착
        </span>
      ) : (
        <span>{name === "rescue" ? "놓쳤을 때" : found ? "못 가요" : "…"}</span>
      )}
      {first && name !== "rescue" && !first.isBroken && (
        <small>
          {isSameAsHard ? (
            <>
              힘든 길과
              <br />
              같은 차
            </>
          ) : (
            <>
              걷기 {Math.round(walkOf(first.journey) / 60)}분<br />
              {describeTransfers(first.journey)}
            </>
          )}
        </small>
      )}
    </button>
  );
}

const LEAVE_STEP = 10 * 60;

/** 나서는 시각을 조금씩 바꿔 본다. */
function LeaveStepper({ leave, isNow, now, onChangeLeave }: WayProps) {
  const step = (direction: number) =>
    onChangeLeave(Math.min(Math.max(leave + direction * LEAVE_STEP, DAWN - hours(24)), DAWN));
  return (
    <div className="leave-at">
      <Stepper less="10분 일찍" more="10분 늦게" onStep={step}>
        {isNow ? "지금" : formatTime(leave)}
      </Stepper>
      나서면
      {!isNow && now !== null && (
        <button type="button" className="text-button" onClick={() => onChangeLeave(null)}>
          지금으로
        </button>
      )}
    </div>
  );
}

function Verdict(props: WayProps & { option: Option }) {
  const { option, options, everyone, choice, stops, time, now, leave, latest } = props;
  const { kind, journey, live, isBroken } = option;
  const easy = options.easy?.[0]?.journey;
  const overnight = everyone?.[choice.home].overnight;
  const rescues = options.rescue ?? [];
  // 심야버스는 첫차와, 첫차는 심야버스와 견준다.
  const isWait = kind === "next" || kind === "overnight" || kind === "first";
  const other = isWait && rescues.find((each) => (kind === "first" ? each.kind === "next" || each.kind === "overnight" : each.kind === "first"));
  if (isBroken) {
    return (
      <p className="verdict broken">
        <strong>{live?.isGone ? "막차가 지나간 뒤예요" : "갈아탈 차를 놓쳐요"}</strong>
        {live?.isGone ? "예정보다 일찍 왔어요" : "첫 차가 늦게 오고 있어요"}
      </p>
    );
  }
  if (kind === "now") {
    return (
      <p className="verdict">
        <strong>
          <time>{formatTime(journey.arrive)}</time> 도착
        </strong>
        {formatDuration(journey.arrive - leave)} 걸려요
      </p>
    );
  }
  return (
    <>
      {stops && <Target kind={kind} journey={journey} stops={stops} />}
      <p className="verdict">
        <strong style={{ color: glowOf(journey.leave - time) }}>
          <time>{formatTime(journey.leave)}</time>까지
        </strong>
        {now !== null && <Countdown until={journey.leave} />}
      </p>
      {kind === "easy" && latest && latest.leave - journey.leave >= 60 && (
        <p className="reason">{describeEasy(journey, latest)}</p>
      )}
      {kind === "last" && easy && journey.leave - easy.leave >= 60 && (
        <p className="reason">{describeHard(journey, easy)}</p>
      )}
      {other && <p className="reason">{describeWait(journey, other.journey, nameOf(other, rescues))}</p>}
      {kind === "last" && overnight && (
        <p className="reason">놓쳐도 심야버스가 {formatTime(overnight.leave)}까지 있어요.</p>
      )}
      {kind === "dash" && stops && <DashAdvice {...props} dash={journey} stops={stops} />}
    </>
  );
}

/** 놓치면 안 되는 차. 막차가 있으면 막차, 없으면 처음 타는 차다. */
function Target({ kind, journey, stops }: Pick<Option, "kind" | "journey"> & { stops: Stops }) {
  const rides = ridesOf(journey);
  const ride = rides.find(({ isLast }) => isLast) ?? rides[0];
  const name = kind === "first" ? "첫차" : ride.isLast ? "막차" : null;
  return (
    <p className="target">
      <LineBadge line={ride.line} /> {name && <strong>{name}</strong>} {shortNameOf(stops.names[ride.stops[0]])}{" "}
      <time>{formatTime(ride.depart)}</time>
    </p>
  );
}

/** 고를 수 있는 길을 부르는 이름 */
function nameOf({ kind, journey }: Option, options: readonly Option[]): string {
  if (kind === "dash") return "뛰어가기";
  if (kind === "first") return "첫차";
  const isOvernight = kind === "overnight" || ridesOf(journey).some(({ line }) => line.kind === "심야");
  if (kind === "overnight" && options.some((each) => each.kind === "next")) return "심야버스 막차";
  if (isOvernight) return "심야버스";
  return kind === "next" ? "남은 차" : describeTransfers(journey);
}

/** 언제 나서서 언제 닿고 무엇을 타는지 */
function OptionRow({ option, options }: { option: Option; options: readonly Option[] }) {
  const { journey } = option;
  return (
    <>
      <strong>{nameOf(option, options)}</strong>
      <span>
        <time>{formatTime(journey.leave)}</time>
        <span className="visually-hidden">에 나서서</span> → <time>{formatTime(journey.arrive)}</time>
        <span className="visually-hidden">에 도착</span>
      </span>
      <span className="lines">
        {ridesOf(journey).map(({ line }, i) => (
          <LineBadge key={i} line={line} />
        ))}
      </span>
    </>
  );
}

const isWalk = (journey: Journey) => ridesOf(journey).length === 0;
