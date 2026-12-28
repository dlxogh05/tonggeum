# 자료

| 자료 | 출처 | 이용 조건 |
|---|---|---|
| 지하철 시각표·역 위치 | 국가철도공단 [운행정보](https://www.data.go.kr/data/15013206/standard.do)·[역사정보](https://www.data.go.kr/data/15013205/standard.do) 표준데이터, 2026-06-30판 | 제한 없음 |
| 서울 버스 | 서울특별시 [노선정보](https://data.seoul.go.kr/dataList/OA-15067/S/1/datasetView.do) | 공공누리 1유형(출처 표시) |
| 경기 버스 | 경기도 [기반정보](https://www.data.go.kr/data/15080658/openapi.do) | 제한 없음 |
| 인천 버스 | 국토교통부 TAGO [버스노선정보](https://www.data.go.kr/data/15098529/openapi.do) | 제한 없음 |
| 서울 버스 실시간 | 서울특별시 [도착정보](https://www.data.go.kr/data/15000314/openapi.do)·[위치정보](https://www.data.go.kr/data/15000332/openapi.do) | 공공누리 1유형(출처 표시) |
| 경기 버스 실시간 | 경기도 [도착정보](https://www.data.go.kr/data/15080346/openapi.do) | 제한 없음 |
| 인천 버스 실시간 | 국토교통부 TAGO [도착정보](https://www.data.go.kr/data/15098530/openapi.do)·[위치정보](https://www.data.go.kr/data/15098533/openapi.do) | 제한 없음 |
| 지하철 실시간 | 서울특별시 [실시간 도착정보](https://data.seoul.go.kr/dataList/OA-12764/F/1/datasetView.do) | 제한 없음 |
| 밤에 붐비는 역 | 서울특별시 [시간대별 승하차 인원](https://data.seoul.go.kr/dataList/OA-12252/S/1/datasetView.do) | 제한 없음 |
| 지도 바탕·동네 이름 | [OpenStreetMap](https://www.openstreetmap.org/copyright) | [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) |

OpenStreetMap에서 만든 `src/data/basemap.json`, `src/data/places.json`과 원본 `data/raw/openStreetMap`은 ODbL을 따른다. © OpenStreetMap 기여자

## 새로 받기

경기 버스는 인증키 없이 받는다. 서울·인천은 `data/schedules`에 남겨 둔 지난번 시각표를 쓴다.

```sh
npm run collect gyeonggiBus
npm run build:data
```

서울·인천 버스와 승차 인원도 새로 받으려면 `.env.example`을 `.env.local`로 복사해 인증키를 넣고 `npm run collect`를 돌린다. 이미 받은 파일은 건너뛰므로, 다시 받을 때는 `data/raw`에서 그 폴더를 먼저 지운다.

지하철은 내려받기 주소가 고정돼 있지 않다. 위 두 표준데이터를 받아 `data/raw/subway/운행정보.xlsx`, `역사정보.xlsx`로 넣는다.

`.github/workflows/refresh.yml`은 매달 첫 화요일에 버스 시각을 새로 받는다. 경기는 늘 받고, 서울·인천은 저장소 비밀값에 `DATA_GO_KR_KEY`가, 승차 인원은 `SEOUL_OPENAPI_KEY`가 있을 때만 받는다. 지역마다 언제 받았는지는 화면의 「자료 출처」에 나온다. 한 종류의 노선이 10% 넘게 줄거나 테스트가 실패하면 멈추고 있던 자료를 둔다.

## 실시간

`api/live.ts`가 탈 차의 위치를 대신 물어다 준다. 배포한 곳의 환경 변수에 버스는 `DATA_GO_KR_KEY`, 지하철은 `SEOUL_SUBWAY_KEY`를 넣는다. 공공데이터포털에서는 위 표의 실시간 자료를 하나씩 활용신청해야 한다. 키가 없거나 답이 오지 않으면 화면은 시각표대로 보인다.

하루에 물을 수 있는 횟수는 서울 버스·경기 버스·지하철이 1,000번, 인천 버스가 10,000번이다(2026-12-29 확인, 활용사례를 등록하면 늘려 준다). 그래서 탈 시각이 40분 안으로 들어온 길만 1분마다 묻고, 나설 때까지 10분이 안 남은 길만 20초마다 묻는다. 같은 정류장에 대한 답은 10초 동안 나눠 쓴다.

## 한계

- 정류장마다 시각이 있는 것은 지하철과 서울 버스뿐이다. 경기·인천 버스는 거리로 추정해 화면에 "쯤"을 붙인다. 막차를 놓치지 않도록 탈 때는 추정의 0.75배로 이르게, 내릴 때는 1.25배로 늦게 잡는다. 2026-12-29 새벽에 경기 버스 막차 114대의 위치를 받아 견주니, 2분 먼저 나가 있어도 놓쳤을 차가 9%였다(0.85배로 잡으면 25%). 1.25배보다 늦은 차는 19%였다.
- 버스 막차는 적힌 시각보다 늦게 오곤 한다. 같은 새벽 서울 막차 40대는 공식 시각보다 중앙값으로 12분 늦었고, 이르게 지나간 것은 한 대(5분)였다. 그래서 탈 때는 적힌 시각을 믿고, 내려서 갈아탈 때만 10분 늦는 것으로 센다.
- 서울 버스의 정류장 시각이 공식 막차보다 일찍 끝나면 이른 쪽을 믿는다. 서울시가 따로 내는 [노선 기본정보](https://data.seoul.go.kr/dataList/OA-15066/F/1/datasetView.do)(2026-11-02판)와 기점 막차를 견주면 665개 노선 중 558개가 5분 안에서 같다. 44개는 15분 넘게 이르게 잡혀 있고 대부분 마을버스다. 15분 넘게 늦게 잡힌 것은 강남01 하나인데, 이 노선은 공식 자료끼리 막차가 다르다.
- 버스는 첫차와 막차 말고는 언제 올지 모르므로 배차간격을 끝까지 기다린 것으로 센다.
- GTX-A는 시각표를 찾지 못해 빠져 있다. 실제보다 일찍 끊긴 것으로 나온다.
- 연말 연장 운행은 반영하지 않는다. 그날의 지연은 처음 타는 차만 실시간으로 본다. 갈아탈 차는 시각표대로 온다고 보고, 지도의 불빛과 동네 목록도 시각표로 셈한다.
- 경기·인천 버스는 다가오는 차가 막차인지 알려 주지 않는다. 화면에는 뒤에 오는 차가 보이는지만 적는다.
- 지하철 시각표는 운영사마다 기준일이 다르다. 우이신설선은 2022년, 인천 2호선은 2024년 것이 가장 최근이다.
