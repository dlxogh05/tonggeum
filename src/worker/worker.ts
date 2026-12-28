import { loadData } from "../data/index.ts";
import { findCurfews, mergeCurfews, NEVER, type Curfews } from "../engine/curfew.ts";
import { findLastRoutes, toJourney } from "../engine/journey.ts";
import { rankMeetings } from "../engine/meeting.ts";
import type { DayType } from "../network/format.ts";
import { toPlane } from "../network/geo.ts";
import { buildNetwork, type Network } from "../network/network.ts";
import type { Input, Output, Question, TaskName, TaskRequest, TaskResponse } from "./messages.ts";

const tasks: { [T in TaskName]: (input: Input<T>) => Promise<Output<T>> } = {
  async openTimetable({ day }) {
    const { visits, count } = await openNetwork(day);
    // 노선이 64개쯤 지나면 가장 붐비는 정류장으로 본다.
    return Float32Array.from({ length: count }, (_, stop) =>
      Math.min(Math.log2(1 + visits.start[stop + 1] - visits.start[stop]) / 6, 1)
    );
  },
  async findCurfews(question) {
    const network = await openNetwork(question.day);
    const everyone = curfewsOf(network, question);
    const { areas } = await loadData("places");
    return {
      curfews: everyone.map(mergeCurfews).reduce(earlier),
      meetings: rankMeetings(network, everyone, areas.map(toPlane))
    };
  },
  async findJourneys({ place, ...question }) {
    const network = await openNetwork(question.day);
    return curfewsOf(network, question).map((curfews) =>
      findLastRoutes(network, curfews, place).map((route) => toJourney(network, route))
    );
  }
};

const networks = new Map<DayType, Promise<Network>>();

function openNetwork(day: DayType): Promise<Network> {
  let network = networks.get(day);
  if (!network) {
    network = Promise.all([loadData("stops"), loadData(day)]).then(([stops, timetable]) =>
      buildNetwork(stops, timetable)
    );
    networks.set(day, network);
    // 받다가 끊겼으면 다음에 다시 받는다.
    network.catch(() => networks.delete(day));
  }
  return network;
}

/** 최근에 구한 집은 다시 계산하지 않는다. 친구를 한 명씩 넣고 빼는 동안 나머지 집은 그대로다. */
const recent = new Map<string, Curfews>();
const RECENT_LIMIT = 12;

function curfewsOf(network: Network, { day, homes, deadline }: Question): Curfews[] {
  return homes.map((home) => {
    const key = [day, deadline, home.x, home.y].join();
    const curfews = recent.get(key) ?? findCurfews(network, home, deadline);
    recent.delete(key);
    recent.set(key, curfews);
    if (recent.size > RECENT_LIMIT) recent.delete(recent.keys().next().value!);
    return curfews;
  });
}

function earlier(a: Int32Array, b: Int32Array): Int32Array {
  return a.map((time, stop) => (time === NEVER || b[stop] === NEVER ? NEVER : Math.min(time, b[stop])));
}

self.onmessage = async ({ data: { id, name, input } }: MessageEvent<TaskRequest>) => {
  const run = tasks[name] as (input: Input<TaskName>) => Promise<Output<TaskName>>;
  const response: TaskResponse = await run(input).then(
    (output) => ({ id, output }),
    (error: unknown) => ({ id, error: error instanceof Error ? error.message : String(error) })
  );
  self.postMessage(response);
};

