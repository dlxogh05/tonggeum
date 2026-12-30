import { useRef } from "react";
import type { StopsFile } from "../network/format.ts";
import { Icon } from "./Icon.tsx";
import "./Sources.css";

/** 자료에 적힌 기준 달이 month다. 없으면 받은 달을 보여 준다. */
const SOURCES = [
  { what: "지하철 1~9호선", who: "서울교통공사", url: "https://data.seoul.go.kr/dataList/OA-101/A/1/datasetView.do" },
  { what: "신분당선", who: "신분당선 누리집", url: "https://www.shinbundang.co.kr/dxline/dxline3_1.jsp" },
  { what: "GTX-A", who: "GTX-A 누리집", url: "https://www.gtx-a.com/trainT.do" },
  { what: "그 밖의 지하철", who: "국가철도공단", url: "https://www.data.go.kr/data/15013206/standard.do", month: "2026-06" },
  { what: "승강장 깊이", who: "서울교통공사", url: "https://www.data.go.kr/data/15071319/fileData.do" },
  { what: "갈아타는 시간", who: "서울교통공사", url: "https://www.data.go.kr/data/15044419/fileData.do" },
  { what: "서울 버스", who: "서울특별시", url: "https://data.seoul.go.kr/dataList/OA-15067/S/1/datasetView.do" },
  { what: "경기 버스", who: "경기도", url: "https://www.data.go.kr/data/15080658/openapi.do" },
  { what: "인천 버스", who: "국토교통부 TAGO", url: "https://www.data.go.kr/data/15098529/openapi.do" },
  { what: "서울에 오는 버스 막차", who: "서울특별시", url: "https://www.data.go.kr/data/15000193/openapi.do" },
  { what: "실시간 위치", who: "서울특별시·경기도·국토교통부", url: "https://www.data.go.kr/data/15000332/openapi.do" },
  {
    what: "신호등 남은 시간",
    who: "서울교통빅데이터플랫폼",
    url: "https://t-data.seoul.go.kr/dataprovide/trafficdataviewopenapi.do?data_id=10381"
  },
  { what: "밤에 붐비는 역", who: "서울특별시", url: "https://data.seoul.go.kr/dataList/OA-12252/S/1/datasetView.do" },
  { what: "지도", who: "© OpenStreetMap 기여자", url: "https://www.openstreetmap.org/copyright" }
];

/** 어디서 언제 가져온 자료인지 */
export function Sources({ collectedOn }: { collectedOn: StopsFile["collectedOn"] | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="text-button sources-button" onClick={() => dialog.current!.showModal()}>
        © OpenStreetMap · 자료 출처
      </button>
      <dialog
        ref={dialog}
        className="sources"
        aria-labelledby="sources-title"
        onClick={(event) => event.target === dialog.current && dialog.current!.close()}
      >
        <header>
          <h2 id="sources-title">자료 출처</h2>
          <button type="button" className="icon-button" aria-label="닫기" onClick={() => dialog.current!.close()}>
            <Icon name="close" />
          </button>
        </header>
        <dl>
          {SOURCES.map(({ what, who, url, month = collectedOn?.[what]?.slice(0, 7) }) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>
                {month && <time dateTime={month}>{month.replace(/-0?/, "년 ")}월</time>}
                <a href={url} target="_blank" rel="noreferrer">
                  {who}
                </a>
              </dd>
            </div>
          ))}
        </dl>
      </dialog>
    </>
  );
}
