import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Journey } from "../engine/journey.ts";
import { CityMap, type CityMapHandle } from "../map/CityMap.tsx";
import type { Scene } from "../map/mapView.ts";
import { toPlane, type Point } from "../network/geo.ts";
import { DAY_AFTER, EVENING, formatTime, hours } from "../plan/clock.ts";
import { writeLink } from "../plan/link.ts";
import { invitationTo, partingOf } from "../plan/parting.ts";
import { homesOf, type Home, type Plan } from "../plan/plan.ts";
import { openPlan, savePlan } from "../plan/savedPlan.ts";
import { REMIND_MINUTES, reminderFile, saveFile } from "../share/calendar.ts";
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
import { useTonight } from "../ui/useTonight.ts";
import { countLit, type Lit } from "./lit.ts";
import { toAreas, toFleet, toLabels, toLegs } from "./scene.ts";
import { useCityData } from "./useCityData.ts";
import { useCoveredEdges } from "./useCoveredEdges.ts";
import { usePlayback } from "./usePlayback.ts";
import { useWays } from "./useWays.ts";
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

const FIRST_CHOICE: Choice = { home: 0, way: null, option: 0 };
/** 지도에 비치는 시각은 이만큼마다 새로 고친다. */
const REFRESH_MS = 15_000;

export function App() {
  const { city, error } = useCityData();
  const tonight = useTonight(REFRESH_MS);
  const [opened] = useState(openPlan);
  const [plan, setPlan] = useState(opened.plan);
  const [asking, setAsking] = useState<"mine" | "friend" | null>(null);
  const [picked, setPicked] = useState(opened.meetAt);
  const [choice, setChoice] = useState(FIRST_CHOICE);
  /** 골라 본 시각. null이면 지금을 따라간다. */
  const [chosenTime, setChosenTime] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const playback = usePlayback(setChosenTime);
  const map = useRef<CityMapHandle>(null);
  const side = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const timeBar = useRef<HTMLDivElement>(null);
  const padding = useCoveredEdges({ side, sheet, timeBar });

  const isSample = homesOf(plan).length === 0;
  const { mine, friends } = plan;
  const homes = useMemo(() => (isSample ? [SAMPLE] : homesOf({ mine, friends })), [isSample, mine, friends]);
  const day = plan.day ?? tonight.day;
  /** 지금 시각. 오늘이 아닌 날을 보고 있으면 null */
  const now = day === tonight.day ? tonight.time : null;
  const nightNow = now !== null && now >= EVENING ? now : null;
  /** 지도에 비치는 시각 */
  const time = chosenTime !== null && chosenTime >= EVENING ? chosenTime : (nightNow ?? hours(23));
  /** 나서 보는 시각. 시각표가 분 단위라 지금 시각의 초는 올림한다. */
  const leave = chosenTime ?? (now === null ? hours(23) : Math.ceil(now / 60) * 60);

  const question = useMemo(
    () => ({
      day,
      homes: homes.map((home) => home.place),
      deadline: plan.deadline ?? NO_DEADLINE,
      maxWalk: plan.maxWalk ?? Infinity
    }),
    [day, homes, plan.deadline, plan.maxWalk]
  );
  const curfews = useAnswer("findCurfews", question);
  const traffic = useAnswer(
    "openTimetable",
    useMemo(() => ({ day }), [day])
  );
  const { everyone, options, way, option } = useWays({
    stops: city.stops,
    question,
    tomorrow: day === tonight.day ? tonight.tomorrow : DAY_AFTER[day],
    place: picked?.place ?? null,
    choice,
    pace: plan.pace,
    now,
    leave
  });
  const journey = option?.journey;
  const live = option?.live;
  const fleet = useMemo(() => (live && city.stops ? toFleet(city.stops, live) : null), [live, city.stops]);

  const lit = useMemo(() => curfews.output && countLit(curfews.output.curfews), [curfews.output]);
  const areas = useMemo(
    () => (city.places && curfews.output ? toAreas(city.places, curfews.output.meetings, homes) : []),
    // homes를 빼 둔 것은 일부러다. 답이 새 집에 맞게 바뀔 때까지 앞의 집 이름을 그대로 쓴다.
    [city.places, curfews.output]
  );
  const labels = useMemo(() => (city.places ? toLabels(city.places, areas) : []), [city.places, areas]);
  const routes = useMemo(
    () =>
      city.stops && picked && everyone
        ? everyone
            .flatMap(({ last }, i) => {
              const isChosen = i === choice.home;
              const shown = isChosen ? journey : last[0];
              return shown ? [{ isChosen, legs: toLegs(city.stops!, picked.place, homes[i].place, shown) }] : [];
            })
            .sort((a, b) => Number(a.isChosen) - Number(b.isChosen))
        : [],
    [city.stops, picked, everyone, choice.home, journey, homes]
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
      routes,
      fleet
    }),
    [city, curfews.output, traffic.output, labels, time, question.homes, isSample, plan.mine, picked, routes, fleet]
  );

  useEffect(() => savePlan(plan), [plan]);
  useEffect(() => map.current!.flyTo([...SEOUL, ...question.homes], 0.05), [question.homes]);
  // 고른 곳에서 집까지 가는 길이 다 보이게 한다. 같은 길의 시각만 바뀔 때는 움직이지 않는다.
  const frame = routes.length > 0 && JSON.stringify([picked, choice.home, way, option?.kind, choice.option]);
  useEffect(() => {
    if (frame) map.current!.flyTo(routes.flatMap(({ legs }) => legs.flatMap(({ path }) => path)), 0.12);
  }, [frame]);
  // 탈 차가 오고 있으면 그 차까지 넣어서 보여 준다.
  const isComing = fleet !== null;
  useEffect(() => {
    if (frame && fleet) map.current!.widen([fleet.vehicles[0].place]);
  }, [frame, isComing]);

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
    setChoice(FIRST_CHOICE);
    setAsking(null);
  };
  const changePlan = (change: Partial<Plan>) => {
    setPlan({ ...plan, ...change });
    setChoice({ ...choice, home: 0, option: 0 });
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
    const url = writeLink(plan, picked, location.origin + location.pathname);
    const parting = everyone && partingOf(homes, everyone);
    const text = picked && parting && `${invitationTo(picked.name, parting, homes.length > 1)}\n${url}`;
    const result = await shareLink(text ? { text } : { title: "오늘 어디서 볼까?", url });
    if (result === "copied") {
      setNotice(`${text ? "해산할 시각과 " : ""}링크를 복사했어요. 친구가 열면 자기 집을 더할 수 있어요.`);
    }
    if (result === "failed") setNotice("링크를 복사하지 못했어요. 다른 브라우저에서 열어 주세요.");
  };
  const remind = ({ leave, arrive }: Journey, home: Home) => {
    const at = new Date(tonight.midnight.getTime() + leave * 1000);
    const details = `${home.name} ${formatTime(arrive)} 도착`;
    saveFile(reminderFile({ title: `${picked!.name}에서 나설 시간`, details, at }));
    setNotice(`달력 파일을 받았어요. 열어서 저장하면 나서기 ${REMIND_MINUTES}분 전에 울려요.`);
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
              {!picked && (
                <button type="button" className="icon-button" aria-label="친구에게 링크 보내기" onClick={share}>
                  <Icon name="send" />
                </button>
              )}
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
        {plan.mine && !asking && (
          <div className="origin">
            <PlaceSearch
              key={picked?.name}
              label="나서는 곳"
              placeholder="어디서 나서나요?"
              gazetteer={city.gazetteer}
              canLocate
              onPick={({ name, place }) => pickPlace(place, name)}
            />
          </div>
        )}
        {now !== null && tonight.news && <p className="news">{tonight.news}</p>}
      </div>

      <main className="sheet" ref={sheet}>
        {picked ? (
          <PlaceCard
            name={picked.name}
            place={picked.place}
            homes={homes}
            everyone={everyone}
            options={options}
            way={way}
            option={option}
            stops={city.stops}
            onShowLive={() => fleet && map.current!.flyTo([fleet.vehicles[0].place, ...fleet.path], 0.3)}
            time={time}
            now={now}
            leave={leave}
            isNow={chosenTime === null && now !== null}
            pace={plan.pace}
            choice={choice}
            onChoose={setChoice}
            onChangeLeave={changeTime}
            onChangePace={(pace) => setPlan({ ...plan, pace })}
            onSetHome={
              plan.mine || picked === opened.meetAt
                ? undefined
                : () => {
                    setMine(picked);
                    setPicked(null);
                  }
            }
            onShare={isSample ? undefined : share}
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
          now={nightNow}
          lit={lit}
          isPlaying={playback.isPlaying}
          onChange={(next) => changeTime(next === nightNow ? null : next)}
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
            <LitSummary lit={lit} time={time} homes={homes} isSample={isSample} />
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
  lit: Lit | null;
  time: number;
  homes: readonly Home[];
  isSample: boolean;
}

/** 이 시각에 집에 갈 수 있는 정류장이 얼마나 되는지 */
function LitSummary({ lit, time, homes, isSample }: LitSummaryProps) {
  if (!lit) return <p>시각표를 펼치는 중이에요.</p>;
  if (lit.overnight[0] === 0) return <p>{homes[0].name}까지 가는 막차를 찾지 못했어요. 수도권 안에서 골라 주세요.</p>;
  const minute = Math.floor((time - EVENING) / 60);
  const count = lit.overnight[minute];
  const overnightOnly = count - lit.last[minute];
  return (
    <p>
      {isSample && `${homes[0].name} 근처에 산다면 `}
      정류장 <strong>{formatCount(count)}곳</strong>에서 {homes.length > 1 && "모두 "}집에 갈 수 있어요
      {overnightOnly > 0 && (
        <>
          . <em>{formatCount(overnightOnly)}곳</em>은 심야버스로만 가요
        </>
      )}
    </p>
  );
}
