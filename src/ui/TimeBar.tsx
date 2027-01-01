import { useId, useMemo, type CSSProperties, type ReactNode } from "react";
import type { Lit } from "../app/lit.ts";
import { AMBER_LEFT, LAMP_LEFT } from "../map/glow.ts";
import { DAWN, EVENING, formatTime, hours } from "../plan/clock.ts";
import { Icon } from "./Icon.tsx";
import "./TimeBar.css";

interface Props {
  time: number;
  /** 지금이 밤이면 그 시각 */
  now: number | null;
  lit: Lit | null;
  isPlaying: boolean;
  /** 재생 단추를 누르면 무엇이 보이는지 */
  playLabel: string;
  onChange(time: number): void;
  onPlay(): void;
  /** 조건을 펼치고 접는다. 폰에서만 단추가 보인다. */
  tuning: { isOpen: boolean; isChanged: boolean; onToggle(): void };
  /** 이 시각에 집에 갈 수 있는 곳이 얼마나 되는지 */
  children: ReactNode;
}

const BAR_MINUTES = 5;
const BAR_COUNT = (DAWN - EVENING) / 60 / BAR_MINUTES;
const TICKS = [21, 22, 23, 24, 25, 26, 27, 28, 29];

const shareOfNight = (time: number) => (time - EVENING) / (DAWN - EVENING);

/**
 * 저녁 아홉 시부터 새벽 다섯 시까지. 막대는 그 시각에 불이 켜진 곳의 수다.
 * 막대 색은 그때 막차가 끊기는 곳이 지금 지도에서 띠는 색이고, 붉은 부분은 심야버스로만 갈 수 있는 곳이다.
 */
export function TimeBar({ time, now, lit, isPlaying, playLabel, onChange, onPlay, tuning, children }: Props) {
  const glow = useId();
  const embers = useId();
  const bars = useMemo(() => lit && { last: drawBars(lit.last, lit), overnight: drawBars(lit.overnight, lit) }, [lit]);
  const isNow = now !== null && Math.abs(now - time) < 60;
  return (
    <section className="time-bar" aria-label="시각">
      <div className="reading">
        <output htmlFor="time">{formatTime(time)}</output>
        <div className="summary">{children}</div>
        <div className="controls">
          {now !== null && !isNow && (
            <button type="button" className="pill-button" onClick={() => onChange(now)}>
              지금
            </button>
          )}
          <button
            type="button"
            className="icon-button tune"
            aria-label="시각표·귀가·걷기 조건"
            aria-expanded={tuning.isOpen}
            data-changed={tuning.isChanged || undefined}
            onClick={tuning.onToggle}
          >
            <Icon name="tune" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={isPlaying ? "멈추기" : playLabel}
            onClick={onPlay}
          >
            <Icon name={isPlaying ? "pause" : "play"} />
          </button>
        </div>
      </div>

      <div className="night">
        <svg viewBox={`0 0 ${BAR_COUNT} 1`} preserveAspectRatio="none" aria-hidden="true">
          <linearGradient id={glow} gradientUnits="userSpaceOnUse" x1="0" x2={BAR_COUNT}>
            <stop offset={shareOfNight(time)} stopColor="var(--line)" />
            <stop offset={shareOfNight(time)} stopColor="var(--ember)" />
            <stop offset={shareOfNight(time + AMBER_LEFT)} stopColor="var(--amber)" />
            <stop offset={shareOfNight(time + LAMP_LEFT)} stopColor="var(--lamp)" />
          </linearGradient>
          <linearGradient id={embers} gradientUnits="userSpaceOnUse" x1="0" x2={BAR_COUNT}>
            <stop offset={shareOfNight(time)} stopColor="var(--line)" />
            <stop offset={shareOfNight(time)} stopColor="var(--ember)" />
          </linearGradient>
          <path d={bars?.overnight} fill={`url(#${embers})`} />
          <path d={bars?.last} fill={`url(#${glow})`} />
        </svg>
        <input
          id="time"
          type="range"
          aria-label="집에 나서는 시각"
          aria-valuetext={formatTime(time)}
          min={EVENING}
          max={DAWN}
          step={60}
          value={time}
          onChange={(event) => onChange(event.target.valueAsNumber)}
        />
      </div>
      <ol className="ticks" aria-hidden="true">
        {TICKS.map((hour) => (
          <li key={hour} style={{ "--at": shareOfNight(hours(hour)) } as CSSProperties}>
            {hour === 24 ? "자정" : hour % 24}
          </li>
        ))}
      </ol>
    </section>
  );
}

function drawBars(counts: Uint32Array, { overnight }: Lit): string {
  const most = Math.max(overnight[0], 1);
  return Array.from({ length: BAR_COUNT }, (_, i) => {
    const height = counts[i * BAR_MINUTES] / most;
    return height > 0 ? `M${i + 0.18} 1V${(1 - height).toFixed(3)}h.64V1z` : "";
  }).join("");
}
