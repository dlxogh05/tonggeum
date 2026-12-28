import { useRef } from "react";
import { Icon } from "./Icon.tsx";
import "./Sources.css";

const SOURCES = [
  { what: "지하철 시각표", who: "국가철도공단", url: "https://www.data.go.kr/data/15013206/standard.do" },
  { what: "서울 버스", who: "서울특별시", url: "https://data.seoul.go.kr/dataList/OA-15067/S/1/datasetView.do" },
  { what: "경기 버스", who: "경기도", url: "https://www.data.go.kr/data/15080658/openapi.do" },
  { what: "인천 버스", who: "국토교통부 TAGO", url: "https://www.data.go.kr/data/15098529/openapi.do" },
  { what: "밤에 붐비는 역", who: "서울특별시", url: "https://data.seoul.go.kr/dataList/OA-12252/S/1/datasetView.do" },
  { what: "지도", who: "© OpenStreetMap 기여자", url: "https://www.openstreetmap.org/copyright" }
];

/** 어디서 가져온 자료인지. collectedOn은 버스 시각을 받은 날 "2026-12-28" */
export function Sources({ collectedOn }: { collectedOn: string | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [year, month] = collectedOn?.split("-").map(Number) ?? [];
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
          {SOURCES.map(({ what, who, url }) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>
                <a href={url} target="_blank" rel="noreferrer">
                  {who}
                </a>
              </dd>
            </div>
          ))}
        </dl>
        {collectedOn && (
          <p>
            버스는 {year}년 {month}월에 받았고, 지하철은 운영사마다 가장 최근에 공개한 시각표예요.
          </p>
        )}
      </dialog>
    </>
  );
}
