import { NEVER } from "../engine/curfew.ts";
import type { Journey } from "../engine/journey.ts";
import { glowOf } from "../map/glow.ts";
import { formatDuration, formatTime } from "../plan/clock.ts";
import type { Home } from "../plan/plan.ts";
import { Icon } from "./Icon.tsx";
import { JourneySteps } from "./JourneySteps.tsx";
import "./PlaceCard.css";

/** 여러 집 가운데 펼친 집과, 그 집에 가는 여러 길 가운데 고른 길 */
export interface Choice {
  home: number;
  journey: number;
}

interface Props {
  name: string;
  homes: readonly Home[];
  /** 집마다 갈 수 있는 길. 맨 앞이 가장 늦게 나서는 길이다. */
  journeys: readonly (readonly Journey[])[] | null;
  stopNames: readonly string[];
  /** 지도에 보이는 시각 */
  time: number;
  /** 지금이 밤이면 그 시각 */
  now: number | null;
  choice: Choice;
  onChoose(choice: Choice): void;
  onSetHome?(): void;
  onRemind(journey: Journey, home: Home): void;
  onClose(): void;
}

/** 지도에서 누른 곳. 언제까지 있을 수 있고 어떻게 돌아가는지 */
export function PlaceCard(props: Props) {
  const { name, homes, journeys, stopNames, time, now, choice, onChoose, onSetHome, onRemind, onClose } = props;
  const home = homes[choice.home];
  const options = journeys?.[choice.home] ?? [];
  const journey = options[choice.journey];
  const until = journeys ? Math.min(...journeys.map((ways) => ways[0]?.leave ?? NEVER)) : null;

  return (
    <article className="place-card">
      <header>
        <h2>{name}</h2>
        {onSetHome && (
          <button type="button" className="pill-button" onClick={onSetHome}>
            <Icon name="house" /> 여기가 내 집
          </button>
        )}
        <button type="button" className="icon-button" aria-label="닫기" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      {until === null ? (
        <p className="pending">막차를 찾는 중이에요.</p>
      ) : (
        <Verdict until={until} time={time} now={now} journeys={journeys!} />
      )}

      {homes.length > 1 && journeys && (
        <ul className="homes">
          {homes.map(({ name: homeName }, i) => {
            const leave = journeys[i]?.[0]?.leave;
            return (
              <li key={`${homeName}${i}`}>
                <button type="button" aria-pressed={i === choice.home} onClick={() => onChoose({ home: i, journey: 0 })}>
                  {homeName}
                  <time>{leave === undefined ? "못 감" : formatTime(leave)}</time>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {options.length > 1 && (
        <ul className="options" aria-label="다른 길">
          {options.map((option, i) => (
            <li key={option.leave}>
              <button
                type="button"
                aria-pressed={i === choice.journey}
                onClick={() => onChoose({ ...choice, journey: i })}
              >
                <time>{formatTime(option.leave)}</time> {describeTransfers(option)}
              </button>
            </li>
          ))}
        </ul>
      )}

      {journey && (
        <JourneySteps
          journey={journey}
          from={name}
          home={home.name}
          stopNames={stopNames}
          onRemind={isWalk(journey) ? undefined : () => onRemind(journey, home)}
        />
      )}
    </article>
  );
}

interface VerdictProps extends Pick<Props, "time" | "now"> {
  until: number;
  journeys: readonly (readonly Journey[])[];
}

/** 언제까지 있을 수 있는지 한마디로 */
function Verdict({ until, time, now, journeys }: VerdictProps) {
  if (until === NEVER) return <p className="verdict gone">여기서 집까지 가는 차를 찾지 못했어요.</p>;
  if (journeys.every(([latest]) => isWalk(latest))) {
    const seconds = Math.max(...journeys.map(([latest]) => latest.arrive - latest.leave));
    return (
      <p className="verdict">
        <strong>걸어서 {formatDuration(seconds)}</strong>
      </p>
    );
  }
  return (
    <p className="verdict">
      <strong style={{ color: glowOf(until - time) }}>
        <time>{formatTime(until)}</time>까지
      </strong>
      {now !== null && (now <= until ? `${formatDuration(until - now)} 남았어요` : "이미 끊겼어요")}
    </p>
  );
}

const isWalk = ({ legs }: Journey) => legs.every(({ mode }) => mode === "walk");

function describeTransfers({ legs }: Journey): string {
  const rides = legs.filter(({ mode }) => mode === "ride").length;
  if (rides === 0) return "걸어서";
  return rides === 1 ? "환승 없이" : `${rides - 1}번 환승`;
}
