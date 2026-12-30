import { parseClock } from "./clock.ts";
import type { Train } from "./trains.ts";

/** 역마다 붙은 시각표를 옮긴 파일. 열차번호는 적혀 있지 않다. */
export interface BoardFile {
  line: string;
  source: string;
  collectedOn: string;
  /** 다른 자료에 자리가 없는 역 */
  stations?: Record<string, { lat: number; lon: number; depth: number }>;
  runs: BoardRun[];
}

/** 한 방향으로 역마다 떠나는 시각. "24:10(정자)"는 정자까지만 간다. */
interface BoardRun {
  day: string;
  boards: Record<string, string>;
  /** 종점. 떠나는 열차가 없어 시각표도 없다. */
  end: string;
}

interface Call {
  time: number;
  /** 도중에 끝나는 열차의 종점 */
  until: string | null;
}

/** 앞뒤 역을 잇는 데 이보다 오래(분) 걸리면 다른 열차다. */
const SLACK = 3;

/** 앞지르는 열차가 없는 노선이라, 역마다의 시각을 먼저 온 순서대로 이으면 열차가 된다. */
export function linkBoards(runs: readonly BoardRun[]): Train[] {
  return runs.flatMap((run) => {
    const stations = [...Object.keys(run.boards), run.end];
    const boards = Object.values(run.boards).map(readCalls);
    const minutes = boards.map((board, i) =>
      i + 1 < boards.length ? usualRun(board, boards[i + 1]) : lastRun(runs, run, stations[i])
    );
    const done: Train[] = [];
    let running: (Train & { until: string | null })[] = [];
    boards.forEach((board, i) => {
      const waiting = [...board];
      for (const train of running) {
        const due = train.times.at(-1)! + minutes[i - 1];
        const at = waiting.findIndex(({ time }) => Math.abs(time - due) <= SLACK);
        if (at < 0) throw new Error(`${run.day} ${stations[i]}에 ${due}분에 올 열차가 없다`);
        train.stations.push(stations[i]);
        // 두 역을 같은 분에 떠난다고 잘못 적힌 열차가 있다.
        train.times.push(Math.max(waiting[at].time, train.times.at(-1)! + 1));
        waiting.splice(at, 1);
      }
      for (const { time, until } of waiting) running.push({ number: 0, day: run.day, stations: [stations[i]], times: [time], until });
      running.sort((a, b) => a.times.at(-1)! - b.times.at(-1)!);
      const next = stations[i + 1];
      const ending = running.filter(({ until }) => next === run.end || until === next);
      running = running.filter((train) => !ending.includes(train));
      for (const { until: _, ...train } of ending) {
        done.push({ ...train, stations: [...train.stations, next], times: [...train.times, train.times.at(-1)! + minutes[i]] });
      }
    });
    return done;
  });
}

const readCalls = (board: string): Call[] =>
  board.split(" ").map((text) => {
    const [, clock, until = null] = /^([\d:]+)(?:\((.+)\))?$/.exec(text)!;
    return { time: parseClock(clock)!, until };
  });

/** 이웃한 두 역을 떠나는 시각의 차이 가운데 가장 흔한 것 */
function usualRun(from: readonly Call[], to: readonly Call[]): number {
  const counts = new Map<number, number>();
  for (const { time } of from) {
    const next = to.find((call) => call.time > time);
    if (next) counts.set(next.time - time, (counts.get(next.time - time) ?? 0) + 1);
  }
  return [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

/** 종점에 닿는 시각은 적혀 있지 않아, 돌아오는 열차가 같은 구간을 달리는 시간으로 본다. */
function lastRun(runs: readonly BoardRun[], { day, end }: BoardRun, before: string): number {
  const back = runs.find((run) => run.day === day && run.boards[end])!;
  return usualRun(readCalls(back.boards[end]), readCalls(back.boards[before]));
}
