import { canCatch, type Live } from "../live/approaching.ts";
import { formatDuration } from "../plan/clock.ts";
import { Icon } from "./Icon.tsx";
import "./LiveStatus.css";
import { useTonight } from "./useTonight.ts";

interface Props {
  live: Live;
  /** 지도에서 보여 준다. */
  onShow(): void;
}

/** 탈 차가 지금 어디쯤 왔는지 */
export function LiveStatus({ live: { ride, walk, vehicles, mine, isGone }, onShow }: Props) {
  const { time } = useTonight(5000);
  const shown = mine ?? vehicles[0];
  if (!shown) return isGone && <p className="live-status">오늘은 운행이 끝났어요</p>;

  const unit = ride.line.kind === "지하철" ? "역" : "정류장";
  const away = shown.ahead.length === 0 ? "들어오는 중" : `${shown.ahead.length}${unit} 전`;
  const until = shown.arrival === null ? null : shown.arrival - time;
  const next = mine && vehicles.find(({ arrival }) => arrival !== null && arrival > mine.arrival!);
  return (
    <button type="button" className="live-status" onClick={onShow}>
      <span>
        {until === null ? (
          <>
            <strong>{away}</strong>에서 오고 있어요
          </>
        ) : shown === mine || canCatch(shown, time + walk) ? (
          <>
            {shown !== mine && "앞차 "}
            <strong>{until < 60 ? "곧 도착" : `${formatDuration(until)} 뒤`}</strong> · {away}
          </>
        ) : (
          <>
            <strong>{until < 60 ? "곧" : `${formatDuration(until)} 뒤`}</strong> 오는 차는 걸어가면 놓쳐요
          </>
        )}
        {shown.isLast && <em> 막차</em>}
        {next && <small>다음 차 {formatDuration(next.arrival! - time)} 뒤</small>}
        {!mine && ride.isLast && vehicles.length === 1 && <small>뒤에 오는 차는 아직 안 보여요</small>}
      </span>
      <Icon name="locate" />
    </button>
  );
}
