import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Journey } from "../engine/journey.ts";
import { CityMap, type CityMapHandle } from "../map/CityMap.tsx";
import type { Scene } from "../map/mapView.ts";
import { toPlane, type Point } from "../network/geo.ts";
import { DAWN, EVENING, formatTime, hours } from "../plan/clock.ts";
import { writeLink } from "../plan/link.ts";
import { homesOf, type Home, type Plan } from "../plan/plan.ts";
import { openPlan, savePlan } from "../plan/savedPlan.ts";
import { reminderFile, saveFile } from "../share/calendar.ts";
import { shareLink } from "../share/shareLink.ts";
import { AreaList } from "../ui/AreaList.tsx";
import { Conditions } from "../ui/Conditions.tsx";
import { Homes } from "../ui/Homes.tsx";
import { Icon } from "../ui/Icon.tsx";
import { PlaceCard, type Choice } from "../ui/PlaceCard.tsx";
import { PlaceSearch } from "../ui/PlaceSearch.tsx";
import { Sources } from "../ui/Sources.tsx";
import { TimeBar } from "../ui/TimeBar.tsx";
import { useAnswer } from "../ui/useAnswer.ts";
import { countLit } from "./lit.ts";
import { toAreas, toLabels, toLegs } from "./scene.ts";
import { useCityData } from "./useCityData.ts";
import { useCoveredEdges } from "./useCoveredEdges.ts";
import { usePlayback } from "./usePlayback.ts";
import { useTonight } from "./useTonight.ts";
import "./App.css";

/** 집을 정하기 전에 보여 줄 밤 */
const SAMPLE: Home = { name: "서현역", place: toPlane({ lat: 37.385, lon: 127.1233 }) };
const SAMPLE_NIGHT = [hours(22), hours(24.25)] as const;

/** 처음에 서울이 다 보이게 하는 네 귀퉁이 */
const SEOUL = [
  { lat: 37.62, lon: 126.83 },
  { lat: 37.47, lon: 127.13 }
].map(toPlane);

/** 첫차가 다닐 때까지 */
const NO_DEADLINE = hours(29);

export function App() {
  const { city, error } = useCityData();
  const tonight = useTonight();
  const [plan, setPlan] = useState(openPlan);
  const [asking, setAsking] = useState<"mine" | "friend" | null>(null);
  const [picked, setPicked] = useState<Home | null>(null);
  const [choice, setChoice] = useState<Choice>({ home: 0, journey: 0 });
  /** 막대로 고른 시각. null이면 지금을 따라간다. */
  const [chosenTime, setChosenTime] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const playback = usePlayback(setChosenTime);
  const map = useRef<CityMapHandle>(null);
  const side = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const timeBar = useRef<HTMLDivElement>(null);
  const padding = useCoveredEdges({ side, sheet, timeBar });

  const isSample = homesOf(plan).length === 0;
  const homes = useMemo(() => (isSample ? [SAMPLE] : homesOf(plan)), [isSample, plan]);
  const day = plan.day ?? tonight.day;
  const now = tonight.time >= EVENING && tonight.time <= DAWN ? tonight.time : null;
  const time = chosenTime ?? now ?? hours(23);

  const question = useMemo(
    () => ({ day, homes: homes.map((home) => home.place), deadline: plan.deadline ?? NO_DEADLINE }),
    [day, homes, plan.deadline]
  );
  const curfews = useAnswer("findCurfews", question);
  const traffic = useAnswer(
    "openTimetable",
    useMemo(() => ({ day }), [day])
  );
  const journeys = useAnswer(
    "findJourneys",
    useMemo(() => picked && { ...question, place: picked.place }, [question, picked])
  );
  const ways = journeys.isFresh ? journeys.output : null;

  const lit = useMemo(() => curfews.output && countLit(curfews.output.curfews), [curfews.output]);
  const areas = useMemo(
    () => (city.places && curfews.output ? toAreas(city.places, curfews.output.meetings, homes) : []),
    // homes를 빼 둔 것은 일부러다. 답이 새 집에 맞게 바뀔 때까지 앞의 집 이름을 그대로 쓴다.
    [city.places, curfews.output]
  );
  const labels = useMemo(() => (city.places ? toLabels(city.places, areas) : []), [city.places, areas]);
  const routes = useMemo(
    () =>
      city.stops && picked && ways
        ? ways
            .flatMap((options, i) => {
              const isChosen = i === choice.home;
              const way = options[isChosen ? choice.journey : 0];
              return way ? [{ isChosen, legs: toLegs(city.stops!, picked.place, homes[i].place, way) }] : [];
            })
            .sort((a, b) => Number(a.isChosen) - Number(b.isChosen))
        : [],
    [city.stops, picked, ways, choice, homes]
  );

  const scene = useMemo<Scene>(
    () => ({
      basemap: city.basemap,
      stops: city.stops,
      curfews: curfews.output?.curfews ?? null,
      traffic: traffic.output,
      labels,
      time,
      homes: question.homes,
      hasMine: isSample || plan.mine !== null,
      place: picked?.place ?? null,
      routes
    }),
    [city, curfews.output, traffic.output, labels, time, question.homes, isSample, plan.mine, picked, routes]
  );

  useEffect(() => savePlan(plan), [plan]);
  useEffect(() => map.current!.flyTo([...SEOUL, ...question.homes], 0.05), [question.homes]);
  // 고른 곳에서 집까지 가는 길이 다 보이게 한다.
  useEffect(() => {
    if (routes.length > 0) map.current!.flyTo(routes.flatMap(({ legs }) => legs.flatMap(({ path }) => path)), 0.12);
  }, [routes]);

  // 처음 온 사람에게는 밤이 지나가는 모습을 한 번 보여 준다.
  const { play, stop } = playback;
  const isReady = curfews.isFresh && traffic.isFresh && city.stops !== null;
  const shouldDemo = isSample && isReady && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (!shouldDemo) return;
    setChosenTime(SAMPLE_NIGHT[0]);
    const timer = setTimeout(() => play(...SAMPLE_NIGHT), 1800);
    return () => clearTimeout(timer);
  }, [shouldDemo, play]);

  const pickPlace = (place: Point, name = city.gazetteer?.nameOf(place) ?? "") => {
    setPicked({ name, place });
    setChoice({ home: 0, journey: 0 });
    setAsking(null);
  };
  const changePlan = (change: Partial<Plan>) => {
    setPlan({ ...plan, ...change });
    setPicked(null);
    setAsking(null);
  };
  const setMine = (home: Home) => {
    stop();
    setChosenTime(null);
    changePlan({ mine: home });
  };
  const changeTime = (next: number | null) => {
    stop();
    setChosenTime(next);
  };

  const share = async () => {
    const result = await shareLink("오늘 어디서 볼까?", writeLink(plan, location.origin + location.pathname));
    if (result === "copied") setNotice("링크를 복사했어요. 친구가 열면 자기 집을 더할 수 있어요.");
    if (result === "failed") setNotice("링크를 복사하지 못했어요. 다른 브라우저에서 열어 주세요.");
  };
  const remind = (journey: Journey, home: Home) => {
    const at = new Date(tonight.midnight.getTime() + journey.leave * 1000);
    const details = `${home.name} ${formatTime(journey.arrive)} 도착`;
    saveFile(reminderFile({ title: `${picked!.name}에서 나설 시간`, details, at }));
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const failure = error ?? curfews.error ?? traffic.error;
  const covered = Object.fromEntries(Object.entries(padding).map(([edge, size]) => [`--covered-${edge}`, `${size}px`]));

  return (
    <div className="app" data-picked={picked !== null || undefined} style={covered as CSSProperties}>
      <CityMap ref={map} scene={scene} padding={padding} onPick={pickPlace} />
      <Sources collectedOn={city.collectedOn} />

      <div className="side" ref={side}>
        <header>
          <h1>통금</h1>
          {!isSample && (
            <>
              <Homes
                plan={plan}
                onChangeMine={() => setAsking("mine")}
                onAddFriend={() => setAsking("friend")}
                onRemoveFriend={(index) => changePlan({ friends: plan.friends.filter((_, i) => i !== index) })}
              />
              <button type="button" className="icon-button" aria-label="친구에게 링크 보내기" onClick={share}>
                <Icon name="send" />
              </button>
            </>
          )}
        </header>
        {(asking || !plan.mine) && (
          <PlaceSearch
            key={asking}
            label={asking === "friend" ? "친구 집은 어디예요?" : "집이 어디예요?"}
            hint={isSample ? "막차가 끊긴 동네부터 불이 꺼져요." : undefined}
            gazetteer={city.gazetteer}
            canLocate={asking !== "friend"}
            onPick={(home) =>
              asking === "friend" ? changePlan({ friends: [...plan.friends, home] }) : setMine(home)
            }
            onCancel={asking ? () => setAsking(null) : undefined}
          />
        )}
      </div>

      <main className="sheet" ref={sheet}>
        {picked ? (
          <PlaceCard
            name={picked.name}
            homes={homes}
            journeys={ways}
            stopNames={city.stops?.names ?? []}
            time={time}
            now={now}
            choice={choice}
            onChoose={setChoice}
            onSetHome={plan.mine ? undefined : () => setMine(picked)}
            onRemind={remind}
            onClose={() => setPicked(null)}
          />
        ) : (
          !isSample && <AreaList areas={areas} isGroup={homes.length > 1} time={time} onPick={({ name, place }) => pickPlace(place, name)} />
        )}
      </main>

      <div className="night-panel" ref={timeBar}>
        <TimeBar
          time={time}
          now={now}
          lit={lit}
          isPlaying={playback.isPlaying}
          onChange={(next) => changeTime(next === now ? null : next)}
          onPlay={() => (playback.isPlaying ? stop() : play(time >= hours(25) ? hours(22) : time, hours(26)))}
        >
          {failure ? (
            <p>
              시각표를 받지 못했어요.{" "}
              <button type="button" className="text-button" onClick={() => location.reload()}>
                다시 불러오기
              </button>
            </p>
          ) : (
            <LitSummary lit={lit && lit[Math.floor((time - EVENING) / 60)]} most={lit?.[0]} homes={homes} isSample={isSample} />
          )}
        </TimeBar>
        <Conditions plan={plan} today={tonight.day} onChange={changePlan} />
      </div>

      <p className="notice" role="status">
        {notice}
      </p>
    </div>
  );
}

/** 12345를 "12,345"로 적는다. toLocaleString은 처음 부를 때 느려서 쓰지 않는다. */
const formatCount = (count: number) => String(count).replace(/\B(?=(\d{3})+$)/g, ",");

interface LitSummaryProps {
  /** 이 시각에 켜져 있는 정류장 수 */
  lit: number | null;
  most: number | undefined;
  homes: readonly Home[];
  isSample: boolean;
}

function LitSummary({ lit, most, homes, isSample }: LitSummaryProps) {
  if (lit === null) return <p>시각표를 펼치는 중이에요.</p>;
  if (most === 0) return <p>{homes[0].name}까지 가는 막차를 찾지 못했어요. 수도권 안에서 골라 주세요.</p>;
  return (
    <p>
      {isSample && `${homes[0].name} 근처에 산다면 `}
      정류장 <strong>{formatCount(lit)}곳</strong>에서 {homes.length > 1 && "모두 "}집에 갈 수 있어요
    </p>
  );
}
