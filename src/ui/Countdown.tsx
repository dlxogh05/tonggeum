import { formatDuration, formatSeconds, hours } from "../plan/clock.ts";
import { useTonight } from "./useTonight.ts";

/** until까지 얼마나 남았는지. 한 시간 안이면 초까지 센다. */
export function Countdown({ until }: { until: number }) {
  const { time } = useTonight(1000);
  const left = until - time;
  if (left <= -60) return <span>{formatDuration(-left)} 전에 끊겼어요</span>;
  if (left <= 0) return <span>지금 나서야 해요</span>;
  return (
    <span>
      <span role="timer">{left < hours(1) ? formatSeconds(left) : formatDuration(left)}</span> 남았어요
    </span>
  );
}
