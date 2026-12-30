/** public/streets에 있는 골목 자료. pipeline/streets.ts가 만들고 화면은 필요한 칸만 받는다. */

/** 한 칸의 한 변(m) */
export const CELL = 2000;
/** 좌표는 이만큼(m)을 1로 센다. */
export const UNIT = 0.5;

/** 길의 종류. 적힌 숫자가 자료에 그대로 들어가므로 순서를 바꾸면 자료도 새로 만든다. */
export const wayKinds = ["큰길", "찻길", "골목", "보행로", "계단", "횡단보도", "신호등 횡단보도", "사유지 길", "자동차만"] as const;
export type WayKind = (typeof wayKinds)[number];

/** 첫 점은 칸의 남서쪽 모서리에서 잰 자리, 그 뒤는 앞 점에서 잰 차이다. x와 y가 번갈아 나온다. */
export type PackedLine = number[];

export interface StreetTile {
  /** 길 이름. ways가 번호로 가리킨다. */
  names: string[];
  /** 갈림길마다 끊은 길. [종류, 이름 번호(없으면 -1), ...선] */
  ways: number[][];
  buildings: PackedLine[];
  greens: PackedLine[];
  waters: PackedLine[];
  /** 지하철 출구. [x, y, 번호] */
  exits: [number, number, string][];
  /** 이름이 보이는 곳. 앞에 있을수록 눈에 띈다. [x, y, 이름] */
  spots: [number, number, string][];
}

export const cellOf = (meters: number) => Math.floor(meters / CELL);
export const tileName = (column: number, row: number) => `${column}_${row}`;
