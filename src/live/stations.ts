/**
 * 실시간 정보에 다른 이름으로 올라 있는 역. 물을 때는 괄호까지 똑같이 적어야 답이 온다.
 * 이름이 같은 역이 다른 노선에도 있으면 앞에 노선을 붙였다. 역마다 직접 물어 확인했다(2026-12-29).
 */
export const LIVE_NAMES: Record<string, string> = {
  "5호선 올림픽공원": "올림픽공원(한국체대)",
  "경의중앙선 신촌": "신촌(경의중앙선)",
  "419민주묘지": "4.19 민주묘지",
  공릉: "공릉(서울산업대입구)",
  광나루: "광나루(장신대)",
  군자: "군자(능동)",
  굽은다리: "굽은다리(강동구민회관앞)",
  남한산성입구: "남한산성입구(성남법원,검찰청)",
  능길: "신길온천",
  대흥: "대흥(서강대앞)",
  몽촌토성: "몽촌토성(평화의문)",
  상도: "상도(중앙대앞)",
  상월곡: "상월곡(한국과학기술연구원)",
  새절: "새절(신사)",
  세종대왕릉: "세종왕릉",
  숭실대입구: "숭실대입구(살피재)",
  신정: "신정(은행정)",
  쌍용: "쌍용(나사렛대)",
  아차산: "아차산(어린이대공원후문)",
  안암: "안암(고대병원앞)",
  어린이대공원: "어린이대공원(세종대)",
  오목교: "오목교(목동운동장앞)",
  월곡: "월곡(동덕여대)",
  월드컵경기장: "월드컵경기장(성산)",
  응암: "응암순환(상선)",
  이수: "총신대입구(이수)",
  자양: "뚝섬유원지",
  증산: "증산(명지대앞)",
  천호: "천호(풍납토성)",
  총신대입구: "총신대입구(이수)",
  평택지제: "지제",
  화랑대: "화랑대(서울여대입구)"
};

/** 실시간 정보를 물을 때 쓰는 역 이름 */
export function liveNameOf(line: string, station: string): string {
  const name = plainName(station);
  return LIVE_NAMES[`${line} ${name}`] ?? LIVE_NAMES[name] ?? name;
}

/** 실시간 정보에 seen으로 적힌 역이 이 노선의 station인지 */
export function isSameStation(line: string, station: string, seen: string): boolean {
  const name = plainName(seen);
  return name === plainName(station) || name === plainName(liveNameOf(line, station));
}

/** "천호(풍납토성)"과 "천호역"처럼 달리 적힌 같은 역 */
const plainName = (name: string) => name.replace(/\(.*\)|[\s.]|역$/g, "");
