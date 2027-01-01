import { useState } from "react";
import { NEVER } from "../engine/curfew.ts";
import { glowOf } from "../map/glow.ts";
import type { Point } from "../network/geo.ts";
import { formatTime } from "../plan/clock.ts";
import "./AreaList.css";

/** 번화가 한 곳과 거기서 나서야 하는 시각 */
export interface Area {
  name: string;
  place: Point;
  /** 모두 막차로 집에 가려면 나서야 하는 시각. 누구 하나라도 갈 수 없으면 NEVER */
  until: number;
  /** 심야버스까지 타면 모두 집에 갈 수 있는 시각. 막차가 끊긴 뒤에 심야버스가 없으면 until과 같다. */
  overnight: number;
  /** 여럿일 때 가장 먼저 일어나야 하는 집 */
  firstToLeave: string | null;
}

interface Props {
  /** 붐비는 순서 */
  areas: readonly Area[];
  isGroup: boolean;
  time: number;
  onPick(area: Area): void;
}

type Order = "busy" | "late";
const ORDER_NAMES: Record<Order, string> = { busy: "붐비는 순", late: "늦게까지 순" };
const SHOWN = 30;

export function AreaList({ areas, isGroup, time, onPick }: Props) {
  // 혼자면 아는 번화가부터, 여럿이면 오래 같이 있을 수 있는 곳부터 보고 싶어 한다.
  const [chosen, setChosen] = useState<Order | null>(null);
  const order = chosen ?? (isGroup ? "late" : "busy");
  const reachable = areas.filter(({ until }) => until !== NEVER);
  const byTime = (a: Area, b: Area) => b.until - a.until || b.overnight - a.overnight;
  const shown = (order === "busy" ? reachable : reachable.toSorted(byTime)).slice(0, SHOWN);

  return (
    <section className="area-list" data-group={isGroup || undefined}>
      <header>
        <h2>{isGroup ? "다 같이 있을 수 있는 동네" : "동네마다 나서야 하는 시각"}</h2>
        <div role="radiogroup" aria-label="순서">
          {Object.entries(ORDER_NAMES).map(([key, name]) => (
            <label key={key}>
              <input type="radio" name="order" checked={order === key} onChange={() => setChosen(key as Order)} />
              {name}
            </label>
          ))}
        </div>
      </header>
      <ol>
        {shown.map((area) => (
          <li key={area.name}>
            <button type="button" data-gone={area.overnight < time || undefined} onClick={() => onPick(area)}>
              <span className="name">{area.name}</span>
              <time data-gone={area.until < time || undefined} style={{ color: glowOf(area.until - time) }}>
                {formatTime(area.until)}
              </time>
              {area.firstToLeave && <span className="more">{area.firstToLeave} 먼저</span>}
              {area.overnight > area.until && (
                <span className="more overnight">심야버스 {formatTime(area.overnight)}</span>
              )}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
