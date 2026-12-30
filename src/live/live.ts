/** api/live의 답. 서버와 화면이 함께 쓴다. */
export interface LiveBuses {
  buses: LiveBus[];
  /** 오늘 운행이 끝났는지. 인천 버스는 알려 주지 않는다. */
  isOver?: boolean;
  /** 지금 도로 사정으로 타는 곳에서 내리는 곳까지 걸리는 시간(초). 서울 버스만 알려 주고, 모르면 null */
  aboard?: number | null;
}
export interface LiveTrains {
  trains: LiveTrain[];
}

export interface LiveBus {
  /** 물을 때마다 같은 차량 번호 */
  id: string;
  /** 타는 곳에 닿기까지 남은 시간(초). 아직 모르면 null */
  seconds: number | null;
  /** 지나온 마지막 정류장이 공식 노선에서 몇 번째인지 */
  order: number;
  /** 위성으로 잰 위치. 경기 버스는 알려 주지 않는다. */
  lat?: number;
  lon?: number;
  isLast: boolean;
}

/** 언제 오는지는 시각표에서 같은 열차를 찾아 셈한다. 남은 시간은 노선 절반이 알려 주지 않고, 알려 줘도 자주 틀린다. */
export interface LiveTrain {
  id: string;
  line: string;
  /** 시각표에 적힌 열차번호. 신분당선은 알려 주지 않아서 null */
  number: number | null;
  /** 지금 있는 역 */
  at: string;
  /** 그 역에 있다고 알려 온 때부터 지난 시간(초). 모르면 null */
  ago: number | null;
  /** 물은 역을 떠나 다음으로 향하는 역 */
  towards: string;
  terminal: string;
  isExpress: boolean;
}
