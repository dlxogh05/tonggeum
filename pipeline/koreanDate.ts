const formatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });

/** 한국 날짜 "2026-12-28". GitHub 서버의 시계는 9시간 늦다. */
export const koreanDate = (time: Date | number): string => formatter.format(time);
