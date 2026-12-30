import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Signal } from "../guide/chase.ts";
import { useCompass } from "../guide/useCompass.ts";
import type { Guidance } from "../guide/useWalk.ts";
import { StreetView, type Look } from "../map/streetView.ts";
import { formatMeters, type Point } from "../network/geo.ts";
import { pointAt } from "../streets/graph.ts";
import { directionOf, type Turn } from "../streets/walk.ts";
import { Icon, type IconName } from "./Icon.tsx";
import "./StreetMap.css";

interface Props {
  guidance: Guidance;
  /** 지금 있는 곳. 모르면 null이고, 나설 곳에서부터의 길을 보여 준다. */
  me: Point | null;
  goal: { place: Point; isHome: boolean; name: string };
  /** 다음에 만날 신호등. 멀거나 언제 바뀌는지 모르면 null */
  signal: Signal | null;
}

/** 나침반이 없을 때는 길을 따라 이만큼(m) 앞을 보고 있다고 친다. */
const LOOK_AHEAD = 15;

/** 가는 쪽이 위로 오는 골목 지도와, 다음에 어디서 꺾는지 */
export function StreetMap({ guidance: { layer, going, leaveBy }, me, goal, signal }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<StreetView | null>(null);
  const [look, setLook] = useState<Look>(me ? "me" : "whole");
  const { walk, progress } = going;
  const [next] = progress.ahead;
  const compass = useCompass();
  const heading = compass ?? directionOf(pointAt(walk.path, progress.at), pointAt(walk.path, progress.at + LOOK_AHEAD));

  useEffect(() => {
    const opened = new StreetView(canvas.current!, setLook);
    setView(opened);
    return () => opened.close();
  }, []);
  const { place, isHome } = goal;
  useEffect(() => {
    view?.show({ layer, path: walk.path, passed: progress.at, turnAt: next?.at ?? null, me, heading, goal: { place, isHome } });
  }, [view, layer, walk, progress, next, me, heading, place, isHome]);
  useEffect(() => view?.lookAt(look), [view, look]);

  return (
    <figure className="street-map">
      <canvas ref={canvas} aria-hidden="true" />
      <figcaption>
        {me ? (
          <TurnSign turn={next} left={next ? next.at - progress.at : progress.left} goal={goal.name} />
        ) : (
          <Sign icon="walk" title={walk.meters < HERE ? "바로 여기예요" : `${goal.name}까지 ${formatMeters(walk.meters)}`}>
            {leaveBy && walk.meters >= HERE && `${leaveBy}번 출구로 나가요`}
          </Sign>
        )}
        {signal && <SignalLight {...signal} />}
      </figcaption>
      {(me || look !== "whole") && (
        <button type="button" className="quiet-button" onClick={() => setLook(look === "me" || !me ? "whole" : "me")}>
          {look === "me" || !me ? "길 전체" : "내 위치"}
        </button>
      )}
      <small>© OpenStreetMap</small>
    </figure>
  );
}

/** 이만큼(m) 안이면 바로 지금이다. */
const HERE = 12;
const SIGNS: Record<Turn["side"], IconName> = { 왼쪽: "left", 오른쪽: "right", 앞: "ahead" };

function TurnSign({ turn, left, goal }: { turn: Turn | undefined; left: number; goal: string }) {
  const isHere = left < HERE;
  const where = isHere ? (turn ? "여기서" : "바로 앞") : turn ? `${formatMeters(left)} 앞` : formatMeters(left);
  const way = turn ? (turn.over ? shortOver(turn.over) : turn.side) : isHere ? "" : "쭉";
  return (
    <Sign icon={turn ? SIGNS[turn.side] : "ahead"} title={`${where} ${way}`}>
      {turn ? describeTurn(turn) : goal}
    </Sign>
  );
}

/** 다음 신호등이 바뀌기까지 */
function SignalLight({ isGreen, left }: Signal) {
  const seconds = Math.ceil(left);
  return (
    <p className="signal" data-green={isGreen || undefined}>
      <i aria-hidden="true" />
      <span>
        <strong>{isGreen ? `초록불 ${seconds}초 남음` : `초록불까지 ${seconds}초`}</strong>
        <small>실제 신호등을 보고 건너요</small>
      </span>
    </p>
  );
}

function Sign({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <p role="status">
      <Icon name={icon} />
      <span>
        <strong>{title}</strong>
        <small>{children}</small>
      </span>
    </p>
  );
}

const shortOver = (over: NonNullable<Turn["over"]>) => (over === "계단" ? "계단" : "횡단보도");

function describeTurn({ side, over, name }: Turn): string | null {
  if (over === null) return name;
  const way = side === "앞" ? "그대로" : side;
  if (over === "계단") return way;
  return over === "신호등 횡단보도" ? `신호등 · ${way} 건너기` : `${way} 건너기`;
}
