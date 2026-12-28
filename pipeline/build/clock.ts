const DAY = 24 * 60;

/** 막차는 새벽 5시 전까지 전날 것으로 센다. */
const LAST_BUS_ENDS = 5 * 60;

/** 첫차는 3시 반이 지나야 그날 것이다. 그보다 이르면 어젯밤 심야버스다. */
const FIRST_BUS_STARTS = 3.5 * 60;

/** "23:41", "2341", 615(=06:15), "24:10"을 분으로. 시각이 아니면 null */
export function parseClock(text: string | number | undefined): number | null {
  const match = /^(\d{1,2}):?(\d{2})(?::\d{2})?$/.exec(String(text ?? "").trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function parseLast(text: string | number | undefined): number | null {
  const minutes = parseClock(text);
  return minutes !== null && minutes < LAST_BUS_ENDS ? minutes + DAY : minutes;
}

export function parseFirst(text: string | number | undefined): number | null {
  const minutes = parseClock(text);
  return minutes !== null && minutes < FIRST_BUS_STARTS ? minutes + DAY : minutes;
}
