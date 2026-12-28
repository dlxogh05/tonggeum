import { loadData } from "../data/index.ts";
import { findCurfews, mergeCurfews, NEVER, type Curfews } from "../engine/curfew.ts";
import { findEasyRoute } from "../engine/easy.ts";
import { delay, findLastRoutes, findRoute, retime, toJourney, type Journey, type Route } from "../engine/journey.ts";
import { rankMeetings } from "../engine/meeting.ts";
import { findDash, findFirstRoute, findShortcut } from "../engine/rescue.ts";
import type { DayType } from "../network/format.ts";
import { toPlane } from "../network/geo.ts";
import { buildNetwork, type Network } from "../network/network.ts";
import { hours } from "../plan/clock.ts";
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
  async findWays({ question, place, pace }) {
    const network = await openNetwork(question.day);
    return curfewsOf(network, question).map((curfews) => {
      const last = findLastRoutes(network, curfews, place);
      return {
        last: last.map((route) => toJourney(network, route)),
        easy: show(network, last[0] && findEasyRoute(network, curfews, place, last[0])),
        dash: show(network, findDash(network, curfews, place, pace))
      };
    });
  },
  async findDeparture({ trip: { day, place, home }, leave }) {
    const network = await openNetwork(day);
    return show(network, findRoute(network, place, home, leave));
  },
  async findSighted({ trip: { day, home }, sightings }) {
    const network = await openNetwork(day);
    return new Map([...sightings].map(([i, { journey, comesAt }]) => [i, retime(network, journey, home, comesAt)]));
  },
  async findFallback({ trip: { day, place, home }, tomorrow, missedAt }) {
    const [tonight, nextDay] = await Promise.all([openNetwork(day), openNetwork(tomorrow)]);
    const later = show(tonight, findFirstRoute(tonight, place, home, missedAt));
    const first = show(nextDay, findFirstRoute(nextDay, place, home, missedAt - DAY));
    const next = soonest([later, first && delay(first, DAY)]);
    const shortcut = findShortcut(tonight, place, home, missedAt);
    return {
      // 조금만 기다리면 집까지 가는 차가 있는데 중간에 내릴 까닭은 없다.
      shortcut:
        shortcut && (!next || shortcut.route.arrive + SHORTCUT_LEAD <= next.arrive)
          ? { ...toJourney(tonight, shortcut.route), meters: shortcut.meters }
          : null,
      next
    };
  }
};

const DAY = hours(24);
/** 다음 차로 집에 가는 것보다 이만큼은 일찍 닿아야 중간까지 갈 만하다. */
const SHORTCUT_LEAD = hours(1);

const show = (network: Network, route: Route | null | undefined) => (route ? toJourney(network, route) : null);

const soonest = (journeys: (Journey | null)[]) =>
  journeys.reduce((best, journey) => (journey && (!best || journey.arrive < best.arrive) ? journey : best), null);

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

