import { loadData } from "../data/index.ts";
import { HOME_WALK_METERS, isWorthwhile, NEVER } from "../engine/curfew.ts";
import { findDepartures } from "../engine/departures.ts";
import { findEasyRoute } from "../engine/easy.ts";
import { delay, findChoices, findLastRoutes, retime, toJourney, type Route } from "../engine/journey.ts";
import { rankMeetings } from "../engine/meeting.ts";
import { findNight, lastFrom, leaveByStops, withoutOvernight, type Night } from "../engine/night.ts";
import { findDash, findFirstRoute } from "../engine/rescue.ts";
import { distance, toPlane, type Point } from "../network/geo.ts";
import { buildNetwork, limitWalks, spotKey, usualNetwork, type Network, type Stroll } from "../network/network.ts";
import { hours, type ServiceDay } from "../plan/clock.ts";
import { measureStrolls, traceStroll } from "../streets/strolls.ts";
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
    await measureAround(question.day, place, question.homes);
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
  async findChoices({ trip: { day, maxWalk, place, home }, leave }) {
    await measureAround(day, place, [home]);
    const usual = usualOf(await openNetwork(day, maxWalk));
    return findChoices(usual, place, home, leave).map((route) => toJourney(usual, route));
  },
  async findSighted({ trip: { day, maxWalk, home }, sightings }) {
    await measureAround(day, home);
    const network = await openNetwork(day, maxWalk);
    return new Map(
      [...sightings].map(([i, { journey, seen, isUsual }]) => [
        i,
        retime(isUsual ? usualOf(network) : network, journey, home, seen)
      ])
    );
  },
  async findFallback({ trip: { day, place, home }, tomorrow, missedAt }) {
    await measureAround(day, place, [home]);
    const [tonight, nextDay] = await Promise.all([openNetwork(day), openNetwork(tomorrow)]);
    const next = show(tonight, findFirstRoute(tonight, place, home, missedAt));
    const morning = show(nextDay, findFirstRoute(nextDay, place, home, missedAt - DAY));
    const first = morning && delay(morning, DAY);
    // 첫차가 더 일찍 데려다주면 밤에 헤맬 까닭이 없다.
    return { next: next && next.arrive <= (first?.arrive ?? Infinity) ? next : null, first };
  },
  async waitForStreets({ day, place, homes }) {
    const startedAt = performance.now();
    await measureAround(day, place, homes, Infinity);
    return performance.now() - startedAt >= PATIENCE;
  },
  async traceStrolls({ day, ends }) {
    const stops = await openNetwork(day);
    return Promise.all(ends.map(([from, to]) => traceStroll(stops, from, to).catch(() => null)));
  },
  async findDepartures({ day, line, from, to }) {
    return findDepartures(await openNetwork(day), line, from, to);
  }
};

const DAY = hours(24);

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
  return { ...buildNetwork(stops, timetable, isLateNight), strolls };
}

/** 골목을 따라 잰 길. 모든 요일의 노선망이 함께 쓴다. */
const strolls = new Map<string, ReadonlyMap<number | string, Stroll | null>>();
const measuring = new Map<string, Promise<void>>();
/** 최근에 잰 곳만 남겨 둔다. */
const STROLL_LIMIT = 40;
/** 골목 자료가 이만큼(ms) 안에 오지 않으면 직선거리로 어림해 답한다. */
const PATIENCE = 4000;

/** place와 집 둘레의 골목을 따라 재 둔다. 집까지 걸을 수도 있으니 place에서 집까지도 잰다. */
async function measureAround(day: ServiceDay, place: Point, homes: readonly Point[] = [], patience = PATIENCE): Promise<void> {
  const stops = await openNetwork(day);
  const measure = (from: Point, others: readonly Point[]) => {
    const key = spotKey(from);
    const known = strolls.get(key);
    if (known && others.every((other) => known.has(spotKey(other)))) return;
    const asked = [key, ...others.map(spotKey)].join(" ");
    let answer = measuring.get(asked);
    if (!answer) {
      answer = measureStrolls(stops, from, others).then(
        (found) => {
          if (!found) return;
          strolls.delete(key);
          strolls.set(key, new Map([...(known ?? []), ...found]));
          if (strolls.size > STROLL_LIMIT) strolls.delete(strolls.keys().next().value!);
        },
        // 받지 못했으면 다음에 물을 때 다시 받는다.
        () => {}
      );
      measuring.set(asked, answer);
      answer.finally(() => measuring.delete(asked));
    }
    return answer;
  };
  const isNear = (home: Point) => distance(place, home) <= HOME_WALK_METERS;
  const measured = Promise.all([measure(place, homes.filter(isNear)), ...homes.map((home) => measure(home, []))]);
  await (patience === Infinity ? measured : Promise.race([measured, new Promise((resolve) => setTimeout(resolve, patience))]));
}

/** 고쳐 만든 노선망은 원래 노선망이 있는 동안 남겨 둔다. */
function derived(change: (network: Network) => Network): (network: Network) => Network {
  const made = new WeakMap<Network, Network>();
  return (network) => {
    const changed = made.get(network) ?? change(network);
    made.set(network, changed);
    return changed;
  };
}

const ordinaryOf = derived(withoutOvernight);
const usualOf = derived(usualNetwork);

/** 최근에 구한 집은 다시 계산하지 않는다. 친구를 한 명씩 넣고 빼는 동안 나머지 집은 그대로다. */
const recent = new Map<string, Night>();
const RECENT_LIMIT = 12;

async function nightsOf({ day, homes, deadline, maxWalk }: Question): Promise<Night[]> {
  await Promise.all(homes.map((home) => measureAround(day, home)));
  const whole = await openNetwork(day, maxWalk);
  return homes.map((home) => {
    const isMeasured = strolls.has(spotKey(home));
    const key = [day, deadline, maxWalk, spotKey(home), isMeasured].join();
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

