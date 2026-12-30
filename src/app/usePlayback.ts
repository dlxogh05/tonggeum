import { useCallback, useEffect, useRef, useState } from "react";

/** 1초에 흘러가는 밤의 길이(초) */
const SPEED = 22 * 60;

export interface Playback {
  isPlaying: boolean;
  /** speed는 1초에 흘러가는 시간(초) */
  play(from: number, to: number, speed?: number): void;
  stop(): void;
}

/** 밤이 지나가는 모습을 빠르게 돌린다. */
export function usePlayback(onChange: (time: number) => void): Playback {
  const [isPlaying, setIsPlaying] = useState(false);
  const frame = useRef(0);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    setIsPlaying(false);
  }, []);

  const play = useCallback(
    (from: number, to: number, speed = SPEED) => {
      cancelAnimationFrame(frame.current);
      setIsPlaying(true);
      const startedAt = performance.now();
      const step = (now: number) => {
        const time = Math.min(from + ((now - startedAt) / 1000) * speed, to);
        onChange(time);
        if (time < to) frame.current = requestAnimationFrame(step);
        else setIsPlaying(false);
      };
      frame.current = requestAnimationFrame(step);
    },
    [onChange]
  );

  useEffect(() => stop, [stop]);
  return { isPlaying, play, stop };
}
