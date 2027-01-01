import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { pathsOf, whereAt } from "../engine/along.ts";
import type { Journey } from "../engine/journey.ts";
import { askCompass } from "../guide/useCompass.ts";
import type { Live } from "../live/approaching.ts";
import { CityMap, type CityMapHandle } from "../map/CityMap.tsx";
import type { Scene } from "../map/mapView.ts";
import { distance, toPlane, type Point } from "../network/geo.ts";
import { findMyPlace, isAllowed } from "../places/myPlace.ts";
import { DAY_AFTER, EVENING, formatTime, hours } from "../plan/clock.ts";
import { writeLink } from "../plan/link.ts";
import { invitationTo, partingOf } from "../plan/parting.ts";
import { homesOf, type Home, type Plan } from "../plan/plan.ts";
import { savePlan, type Opened } from "../plan/savedPlan.ts";
import { REMIND_MINUTES, reminderFile, saveFile } from "../share/calendar.ts";
import { shareLink } from "../share/shareLink.ts";
import { AreaList, type Area } from "../ui/AreaList.tsx";
import { Conditions } from "../ui/Conditions.tsx";
import { Guide } from "../ui/Guide.tsx";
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
import { useFleets } from "./useFleets.ts";
import { usePaths } from "./usePaths.ts";
import { usePlayback } from "./usePlayback.ts";
import { useTrace } from "./useTrace.ts";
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

/** 집에서 이 안에 있으면(m) 이미 집에 온 것이다. */
const AT_HOME = 500;
/** 이만큼(m) 넘게 옮겨 갔으면 막차를 새로 찾는다. */
const MOVED = 150;

/** 나서는 곳. isHere면 지금 있는 곳이다. */
type Origin = Home & { isHere?: boolean };

const FIRST_CHOICE: Choice = { home: 0, way: null, option: 0 };
/** 귀갓길을 미리 가 보는 데 걸리는 시간(초) */
const PREVIEW_SECONDS = 14;
/** 지도에 비치는 시각은 이만큼마다 새로 고친다. */
const REFRESH_MS = 15_000;

export function App({ opened }: { opened: Opened }) {
  const { city, error } = useCityData();
  const tonight = useTonight(REFRESH_MS);
  const [plan, setPlan] = useState(opened.plan);
  const [asking, setAsking] = useState<"mine" | "friend" | null>(null);
  const [picked, setPicked] = useState<Origin | null>(opened.meetAt);
  const [isLocating, setIsLocating] = useState(false);
  const [choice, setChoice] = useState(FIRST_CHOICE);
  /** 골라 본 시각. null이면 지금을 따라간다. */
  const [chosenTime, setChosenTime] = useState<number | null>(null);
  const [isFolded, setIsFolded] = useState(false);
  const hasConditions = plan.day !== null || plan.deadline !== null || plan.maxWalk !== null;
  /** 폰에서 조건을 펼쳤는지. 바꿔 둔 조건이 있으면 펼친 채로 연다. */
  const [isTuning, setIsTuning] = useState(hasConditions);
  const [notice, setNotice] = useState<string | null>(null);
  const playback = usePlayback(setChosenTime);
  /** 귀갓길을 미리 가 보는 동안 흐르는 시각. 아니면 null */
  const [previewTime, setPreviewTime] = useState<number | null>(null);
  const preview = usePlayback(setPreviewTime);
  const [guided, setGuided] = useState<{ journey: Journey; place: Point; home: Home } | null>(null);
  /** 시간표를 펼친 구간에 오고 있는 차 */
  const [boardLive, setBoardLive] = useState<Live | null>(null);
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
  const inNight = (time: number | null) => (time !== null && time >= EVENING ? time : (nightNow ?? hours(23)));
  const time = inNight(previewTime ?? chosenTime);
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
  const tomorrow = day === tonight.day ? tonight.tomorrow : DAY_AFTER[day];
  const { everyone, options, way, option } = useWays({
    stops: city.stops,
    question,
    tomorrow,
    place: picked?.place ?? null,
    choice,
    pace: plan.pace,
    now,
    leave
  });
  const journey = option?.journey;
  /** 집마다 지도에 그을 길 */
  const shown = useMemo(() => everyone?.map(({ last }, i) => (i === choice.home ? journey : last[0])) ?? [], [everyone, choice.home, journey]);
  const trace = useTrace(city.stops, shown.flatMap((each) => each?.legs.flatMap((leg) => (leg.mode === "ride" ? [leg.stops] : [])) ?? []));
  const fleets = useFleets(option, { stops: city.stops, now, boardLive });
  const live = boardLive ?? option?.live;
  /** 처음 탈 차나, 시간표를 펼친 구간에 오는 차 */
  const fleet = useMemo(() => (live && trace ? toFleet(trace, live) : null), [live, trace]);

  const lit = useMemo(() => curfews.output && countLit(curfews.output.curfews), [curfews.output]);
  const areas = useMemo(
    () => (city.places && curfews.output ? toAreas(city.places, curfews.output.meetings, homes) : []),
    // homes를 빼 둔 것은 일부러다. 답이 새 집에 맞게 바뀔 때까지 앞의 집 이름을 그대로 쓴다.
    [city.places, curfews.output]
  );
  /** 밤이 지나가는 모습을 보는 중. 폰에서는 조작부를 감추고 불빛만 보여 준다. 집을 묻는 동안에는 감추지 않는다. */
  const isWatching = playback.isPlaying && !isSample && !picked;
  // 갈 길이나 불빛을 보는 동안에는 그것이 잘 보이게 이름만 적는다.
  const hasTimes = picked === null && !playback.isPlaying;
  const labels = useMemo(() => (city.places ? toLabels(city.places, areas, hasTimes) : []), [city.places, areas, hasTimes]);
  const chosenHome = homes[choice.home]?.place;
  const paths = usePaths(city.stops, trace, day, picked?.place ?? null, chosenHome, journey);
  const routes = useMemo(
    () =>
      trace && picked
        ? shown
            .flatMap((each, i) => {
              if (!each) return [];
              const isChosen = i === choice.home;
              const lines = (isChosen && paths) || pathsOf(trace, picked.place, homes[i].place, each.legs);
              return [{ isChosen, legs: toLegs(each, lines) }];
            })
            .sort((a, b) => Number(a.isChosen) - Number(b.isChosen))
        : [],
    [trace, picked, shown, choice.home, paths, homes]
  );

  const me = previewTime !== null && journey && paths ? whereAt(journey, paths, previewTime) : null;
  const isPreviewing = me !== null;
  /** 끝까지 갔으면 집에 닿은 모습을 잠깐 보여 주고 지금으로 돌아온다. */
  const isPreviewOver = previewTime !== null && !preview.isPlaying;
  useEffect(() => {
    if (!isPreviewOver) return;
    const timer = setTimeout(() => setPreviewTime(null), 1500);
    return () => clearTimeout(timer);
  }, [isPreviewOver]);
  const stopPreview = () => {
    preview.stop();
    setPreviewTime(null);
  };
  const togglePreview = () => {
    if (isPreviewing || !journey) return stopPreview();
    stop();
    preview.play(journey.leave, journey.arrive, (journey.arrive - journey.leave) / PREVIEW_SECONDS);
  };

  const showFleet = useRef(() => {});
  useEffect(() => {
    showFleet.current = () => fleet && map.current!.flyTo([fleet.vehicles[0].place, ...fleet.vehicles[0].ahead], 0.3);
  });

  const board = useMemo(() => {
    if (!city.stops) return null;
    const isMorning = option?.kind === "first";
    return {
      stops: city.stops,
      day: isMorning ? tomorrow : day,
      shift: isMorning ? hours(24) : 0,
      now,
      collectedOn: city.collectedOn,
      onLive: setBoardLive,
      onShow: () => showFleet.current()
    };
  }, [city.stops, city.collectedOn, option?.kind, tomorrow, day, now]);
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
      fleets,
      me: me?.place ?? null
    }),
    [city, curfews.output, traffic.output, labels, time, question.homes, isSample, plan.mine, picked, routes, fleets, me?.place]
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

  const nameOf = (place: Point) => city.gazetteer?.nameOf(place) ?? "";
  const pickPlace = (place: Point, name = nameOf(place), isHere = false) => {
    stopPreview();
    setPicked({ name, place, isHere });
    setChoice(FIRST_CHOICE);
    setAsking(null);
  };
  const changePlan = (change: Partial<Plan>) => {
    setPlan({ ...plan, ...change });
    setChoice({ ...choice, home: 0, option: 0 });
    setAsking(null);
  };
  /** 지금 있는 곳을 찾아 then에 넘긴다. */
  const locate = async (then: (place: Point) => void, onFail = () => {}) => {
    setIsLocating(true);
    await findMyPlace().then(then, onFail);
    setIsLocating(false);
  };
  const describeLost = () => setNotice("위치를 알 수 없어요. 브라우저에서 위치를 허용하거나 이름으로 찾아 주세요.");
  const startHere = () => locate((place) => pickPlace(place, undefined, true), describeLost);
  /** 누르지 않아도 지금 있는 곳의 막차를 펼친다. 이미 집이거나, 찾는 동안 다른 곳을 골랐으면 그대로 둔다. */
  const hasPicked = useRef(false);
  hasPicked.current = picked !== null;
  const startHereUnlessHome = (home: Home) =>
    locate((place) => {
      if (!hasPicked.current && distance(place, home.place) > AT_HOME) pickPlace(place, undefined, true);
    });
  const setMine = (home: Home) => {
    stop();
    setChosenTime(null);
    changePlan({ mine: home });
    if (!picked) startHereUnlessHome(home);
  };

  // 집을 정해 둔 사람이 열면 지금 있는 곳의 막차부터 보여 준다.
  const isRecognized = plan.mine !== null && city.gazetteer !== null;
  useEffect(() => {
    if (!isRecognized || picked) return;
    isAllowed().then((allowed) => {
      if (allowed) startHereUnlessHome(plan.mine!);
    });
    // 열 때 한 번만 한다. 카드를 닫은 뒤에 다시 펼치지 않는다.
  }, [isRecognized]);
  // 자리를 옮기고 다시 열면 그 자리의 막차로 바꾼다.
  const here = picked?.isHere ? picked.place : null;
  useEffect(() => {
    if (!here) return;
    const follow = async () => {
      if (document.hidden) return;
      const place = await findMyPlace().catch(() => here);
      if (distance(place, here) > MOVED) setPicked({ name: nameOf(place), place, isHere: true });
    };
    document.addEventListener("visibilitychange", follow);
    return () => document.removeEventListener("visibilitychange", follow);
  }, [here, city.gazetteer]);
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
    <div
      className="app"
      data-sample={isSample || undefined}
      data-picked={picked !== null || undefined}
      data-folded={isFolded || undefined}
      data-watching={isWatching || undefined}
      style={covered as CSSProperties}
    >
      <CityMap ref={map} scene={scene} padding={padding} onPick={(place) => (isWatching ? stop() : pickPlace(place))} />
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
            hint={isSample ? "집을 넣으면 지금 있는 곳에서 몇 시에 나서야 막차를 타는지 알려 줘요." : undefined}
            gazetteer={city.gazetteer}
            onLocate={
              asking === "friend"
                ? undefined
                : () => locate((place) => setMine({ name: nameOf(place), place }), describeLost)
            }
            locateLabel="지금 있는 곳이 집이에요"
            isLocateWide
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
              onLocate={startHere}
              locateLabel="지금 있는 곳에서 나서기"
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
            isHere={picked.isHere}
            place={picked.place}
            homes={homes}
            everyone={everyone}
            options={options}
            way={way}
            option={option}
            stops={city.stops}
            board={board}
            previewLeg={me?.leg ?? null}
            onPreview={togglePreview}
            onGuide={
              now === null
                ? undefined
                : ({ journey }) => {
                    stopPreview();
                    askCompass();
                    setGuided({ journey, place: picked.place, home: homes[choice.home] });
                  }
            }
            time={inNight(chosenTime)}
            now={now}
            leave={leave}
            isNow={chosenTime === null && now !== null}
            pace={plan.pace}
            choice={choice}
            onChoose={(next) => {
              stopPreview();
              setChoice(next);
            }}
            onChangeLeave={changeTime}
            measuredPace={plan.measuredPace}
            onChangePace={(pace) => setPlan({ ...plan, pace })}
            onSetHome={
              plan.mine || picked === opened.meetAt
                ? undefined
                : () => {
                    setMine(picked);
                    setPicked(null);
                    startHereUnlessHome(picked);
                  }
            }
            onShare={isSample ? undefined : share}
            onRemind={remind}
            isFolded={isFolded}
            onFold={() => setIsFolded(!isFolded)}
            onClose={() => {
              stopPreview();
              setPicked(null);
            }}
          />
        ) : (
          !isSample && (
            <>
              {plan.mine && (
                <button type="button" className="pill-button here" disabled={isLocating} onClick={startHere}>
                  <Icon name="locate" /> {isLocating ? "찾는 중이에요" : "여기서 막차 보기"}
                </button>
              )}
              <AreaList areas={areas} isGroup={homes.length > 1} time={time} onPick={({ name, place }) => pickPlace(place, name)} />
            </>
          )
        )}
      </main>

      <div className="night-panel" ref={timeBar} data-tuning={isTuning || undefined}>
        <TimeBar
          time={time}
          now={nightNow}
          lit={lit}
          isPlaying={playback.isPlaying || preview.isPlaying}
          playLabel={journey ? "귀갓길 미리 가 보기" : "밤이 지나가는 모습 보기"}
          onChange={(next) => changeTime(next === nightNow ? null : next)}
          onPlay={() => {
            if (playback.isPlaying) stop();
            else if (journey) togglePreview();
            else play(time >= hours(25) ? hours(22) : time, hours(26));
          }}
          tuning={{ isOpen: isTuning, isChanged: hasConditions, onToggle: () => setIsTuning(!isTuning) }}
        >
          {failure ? (
            <p>
              시각표를 받지 못했어요.{" "}
              <button type="button" className="text-button" onClick={() => location.reload()}>
                다시 불러오기
              </button>
            </p>
          ) : (
            <LitSummary lit={lit} time={time} homes={homes} isSample={isSample} areas={areas} />
          )}
        </TimeBar>
        <Conditions plan={plan} today={tonight.day} onChange={changePlan} />
      </div>

      {guided && city.stops && (
        <Guide
          {...guided}
          stops={city.stops}
          pace={plan.pace}
          onMeasure={(pace) => setPlan((plan) => ({ ...plan, pace, measuredPace: pace }))}
          onRestart={(place) => {
            setGuided(null);
            changeTime(null);
            pickPlace(place);
          }}
          onClose={() => setGuided(null)}
        />
      )}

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
  areas: readonly Area[];
}

/** 이 시각에 집에 갈 수 있는 정류장이 얼마나 되는지 */
function LitSummary({ lit, time, homes, isSample, areas }: LitSummaryProps) {
  if (!lit) return <p>시각표를 펼치는 중이에요.</p>;
  if (lit.overnight[0] === 0) return <p>{homes[0].name}까지 가는 막차를 찾지 못했어요. 수도권 안에서 골라 주세요.</p>;
  const minute = Math.floor((time - EVENING) / 60);
  const count = lit.overnight[minute];
  const overnightOnly = count - lit.last[minute];
  const [closing] = areas.filter(({ until }) => until >= EVENING + (minute + 1) * 60).sort((a, b) => a.until - b.until);
  return (
    <>
      {/* 폰에서는 불빛의 뜻만 짧게 적고 수는 넓은 화면에만 적는다. */}
      <p className="meaning">
        {isSample ? `${homes[0].name}이 집이라면` : "불이 켜진 곳에서는"}
        <br />
        {isSample ? "불이 켜진 곳에서 갈 수 있어요" : `아직 ${homes.length > 1 ? "모두 " : ""}집에 갈 수 있어요`}
      </p>
      <p className="counts">
        {isSample && `${homes[0].name} 근처에 산다면 `}
        정류장 <strong>{formatCount(count)}곳</strong>에서 {homes.length > 1 && "모두 "}집에 갈 수 있어요
        {overnightOnly > 0 && (
          <>
            . <em>{formatCount(overnightOnly)}곳</em>은 심야버스로만 가요
          </>
        )}
        {closing && (
          <>
            . 다음으로 끊기는 곳은 <strong>{closing.name}</strong> {formatTime(closing.until)}
          </>
        )}
      </p>
    </>
  );
}
