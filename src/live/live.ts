/** api/live의 답. 서버와 화면이 함께 쓴다. */
export interface LiveBuses {
  buses: LiveBus[];
  /** 오늘 운행이 끝났는지. 인천 버스는 알려 주지 않는다. */
  isOver?: boolean;
}
export interface LiveTrains {
  trains: LiveTrain[];
}

interface LiveVehicle {
  /** 물을 때마다 같은 차량 번호 */
  id: string;
  /** 타는 곳에 닿기까지 남은 시간(초). 아직 모르면 null */
  seconds: number | null;
  isLast: boolean;
}

export interface LiveBus extends LiveVehicle {
  /** 지나온 마지막 정류장이 공식 노선에서 몇 번째인지 */
  order: number;
  /** 위성으로 잰 위치. 경기 버스는 알려 주지 않는다. */
  lat?: number;
  lon?: number;
}

export interface LiveTrain extends LiveVehicle {
  line: string;
  /** 지금 있는 역 */
  at: string;
  /** 이 역을 떠나 다음으로 향하는 역 */
  towards: string;
  terminal: string;
  isExpress: boolean;
}
