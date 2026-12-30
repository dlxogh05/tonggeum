import { loadData } from "../data/index.ts";
import { isWorthwhile, NEVER } from "../engine/curfew.ts";
import { findEasyRoute } from "../engine/easy.ts";
import { delay, findLastRoutes, findRoute, retime, toJourney, type Route } from "../engine/journey.ts";
import { rankMeetings } from "../engine/meeting.ts";
import { findNight, lastFrom, leaveByStops, withoutOvernight, type Night } from "../engine/night.ts";
import { findDash, findFirstRoute, findShortcut } from "../engine/rescue.ts";
import { toPlane } from "../network/geo.ts";
import { buildNetwork, limitWalks, type Network } from "../network/network.ts";
import { hours, type ServiceDay } from "../plan/clock.ts";
import type { Input, Output, Question, TaskName, TaskRequest, TaskResponse } from "./messages.ts";

const tasks: { [T in TaskName]: (input: Input<T>) => Promise<Output<T>> } = {
  async prepare({ day }) {
    openNetwork(day);
  },
  async openTimetable({ day }) {
    const { visits, count } = await openNetwork(day);
    // 노선이 64개쯤 지나면 가장 붐비는 정류장으로 본다.
    return Float32Array.from({ length: count }, (_, stop) =>
      Math.min(Math.log2(1 + visits.start[stop + 1] - visits.start[stop]) / 6, 1)
    );
  },
  async findCurfews(question) {
    const everyone = await nightsOf(question);
    const { areas } = await loadData("places");
    const curfews = everyone.map(leaveByStops).reduce((a, b) => ({
      last: earlier(a.last, b.last),
      overnight: earlier(a.overnight, b.overnight)
    }));
    return { curfews, meetings: rankMeetings(everyone, areas.map(toPlane)) };
  },
  async findWays({ question, place, pace }) {
    const everyone = await nightsOf(question);
    return everyone.map((night) => {
      const { network, curfews } = lastFrom(night, place);
      const last = findLastRoutes(network, curfews, place);
      const { network: whole, curfews: overnights } = night.overnight;
      const [overnight] = findLastRoutes(whole, overnights, place);
      return {
        last: last.map((route) => toJourney(network, route)),
        easy: show(network, last[0] && findEasyRoute(network, curfews, place, last[0])),
        dash: show(network, findDash(network, curfews, place, pace)),
        overnight: overnight && isWorthwhile(overnight.leave, last[0].leave) ? toJourney(whole, overnight) : null
      };
    });
  },
  async findDeparture({ trip: { day, maxWalk, place, home }, leave }) {
    const network = await openNetwork(day, maxWalk);
    return show(network, findRoute(network, place, home, leave));
  },
  async findSighted({ trip: { day, maxWalk, home }, sightings }) {
    const network = await openNetwork(day, maxWalk);
    return new Map([...sightings].map(([i, { journey, seen }]) => [i, retime(network, journey, home, seen)]));
  },
  async findFallback({ trip: { day, place, home }, tomorrow, missedAt }) {
    const [tonight, nextDay] = await Promise.all([openNetwork(day), openNetwork(tomorrow)]);
    const next = show(tonight, findFirstRoute(tonight, place, home, missedAt));
    const morning = show(nextDay, findFirstRoute(nextDay, place, home, missedAt - DAY));
    const first = morning && delay(morning, DAY);
    const soonest = Math.min(next?.arrive ?? Infinity, first?.arrive ?? Infinity);
    const shortcut = findShortcut(tonight, place, home, missedAt);
    return {
      // 조금만 기다리면 집까지 가는 차가 있는데 중간에 내릴 까닭은 없다.
      shortcut:
        shortcut && shortcut.route.arrive + SHORTCUT_LEAD <= soonest
          ? { ...toJourney(tonight, shortcut.route), meters: shortcut.meters }
          : null,
      // 첫차가 더 일찍 데려다주면 밤에 헤맬 까닭이 없다.
      next: next && next.arrive <= soonest ? next : null,
      first
    };
  }
};

const DAY = hours(24);
/** 다음 차로 집에 가는 것보다 이만큼은 일찍 닿아야 중간까지 갈 만하다. */
const SHORTCUT_LEAD = hours(1);

const show = (network: Network, route: Route | null | undefined) => (route ? toJourney(network, route) : null);

const networks = new Map<string, Promise<Network>>();

function openNetwork(day: ServiceDay, maxWalk = Infinity): Promise<Network> {
  const key = `${day} ${maxWalk}`;
  let network = networks.get(key);
  if (!network) {
    network = maxWalk === Infinity ? readNetwork(day) : openNetwork(day).then((whole) => limitWalks(whole, maxWalk));
    networks.set(key, network);
    // 받다가 끊겼으면 다음에 다시 받는다.
    network.catch(() => networks.delete(key));
  }
  return network;
}

async function readNetwork(day: ServiceDay): Promise<Network> {
  const isLateNight = day === "late";
  const [stops, timetable] = await Promise.all([loadData("stops"), loadData(isLateNight ? "weekday" : day)]);
  return buildNetwork(stops, timetable, isLateNight);
}

/** 심야버스를 뺀 노선망은 원래 노선망이 있는 동안 남겨 둔다. */
const ordinaries = new WeakMap<Network, Network>();

function ordinaryOf(whole: Network): Network {
  const ordinary = ordinaries.get(whole) ?? withoutOvernight(whole);
  ordinaries.set(whole, ordinary);
  return ordinary;
}

/** 최근에 구한 집은 다시 계산하지 않는다. 친구를 한 명씩 넣고 빼는 동안 나머지 집은 그대로다. */
const recent = new Map<string, Night>();
const RECENT_LIMIT = 12;

async function nightsOf({ day, homes, deadline, maxWalk }: Question): Promise<Night[]> {
  const whole = await openNetwork(day, maxWalk);
  return homes.map((home) => {
    const key = [day, deadline, maxWalk, home.x, home.y].join();
    const night = recent.get(key) ?? findNight(whole, ordinaryOf(whole), home, deadline);
    recent.delete(key);
    recent.set(key, night);
    if (recent.size > RECENT_LIMIT) recent.delete(recent.keys().next().value!);
    return night;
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

