import { useState } from "react";
import { NEVER } from "../engine/curfew.ts";
import { glowOf } from "../map/glow.ts";
import type { Point } from "../network/geo.ts";
import { formatTime, hours } from "../plan/clock.ts";
import "./AreaList.css";

/** 번화가 한 곳과 거기서 나서야 하는 시각 */
export interface Area {
  name: string;
  place: Point;
  /** 모두 집에 가려면 나서야 하는 시각. 누구 하나라도 갈 수 없으면 NEVER */
  until: number;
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
/** 이때 나서도 집에 갈 수 있으면 심야버스가 밤새 다니는 곳이다. */
const ALL_NIGHT = hours(28);

export function AreaList({ areas, isGroup, time, onPick }: Props) {
  // 혼자면 아는 번화가부터, 여럿이면 오래 같이 있을 수 있는 곳부터 보고 싶어 한다.
  const [chosen, setChosen] = useState<Order | null>(null);
  const order = chosen ?? (isGroup ? "late" : "busy");
  const reachable = areas.filter(({ until }) => until !== NEVER);
  const shown = (order === "busy" ? reachable : reachable.toSorted((a, b) => b.until - a.until)).slice(0, SHOWN);

  return (
    <section className="area-list">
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
            <button type="button" data-gone={area.until < time || undefined} onClick={() => onPick(area)}>
              <span className="name">{area.name}</span>
              <time style={{ color: glowOf(area.until - time) }}>
                {area.until >= ALL_NIGHT ? "밤새" : formatTime(area.until)}
              </time>
              {area.firstToLeave && <span className="first">{area.firstToLeave} 먼저</span>}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
