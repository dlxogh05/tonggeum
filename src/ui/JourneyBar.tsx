import type { CSSProperties } from "react";
import type { Journey } from "../engine/journey.ts";
import { formatDuration } from "../plan/clock.ts";
import { Icon } from "./Icon.tsx";
import "./JourneyBar.css";
import { minutesOf } from "./JourneySteps.tsx";
import { lineColors, lineLabel } from "./lines.ts";

/** 얼마나 걷고 얼마나 타는지. 칸의 폭이 걸리는 시간이다. */
export function JourneyBar({ journey: { legs } }: { journey: Journey }) {
  return (
    <ol className="journey-bar" aria-label="걷고 타는 시간">
      {legs.map((leg, i) => {
        const seconds = leg.mode === "walk" ? leg.seconds : leg.aboard;
        const minutes = minutesOf(seconds);
        const colors = leg.mode === "ride" ? lineColors(leg.line) : null;
        return (
          <li key={i} className={leg.mode} style={{ flexGrow: seconds, ...colors } as CSSProperties}>
            {leg.mode === "walk" ? <Icon name="walk" /> : <span className="visually-hidden">{lineLabel(leg.line)}</span>}
            {/* 좁은 칸에도 들어가게 걷는 시간은 숫자만 적는다. */}
            {leg.mode === "walk" ? minutes : formatDuration(minutes * 60)}
          </li>
        );
      })}
    </ol>
  );
}
