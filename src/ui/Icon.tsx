/** 24×24 칸에 선으로 그린 그림. 글자 색을 따라간다. */
const PATHS = {
  search: "M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5",
  house: "M4.5 10.6 12 4.2l7.5 6.4V20h-5.1v-5.4H9.6V20H4.5z",
  locate: "M12 17.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM12 2.5v4m0 11v4M2.5 12h4m11 0h4",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  up: "m5.5 15 6.5-6.5 6.5 6.5",
  down: "m5.5 9 6.5 6.5L18.5 9",
  close: "m6 6 12 12M18 6 6 18",
  play: "M8 5.2v13.6L18.6 12z",
  pause: "M8.5 5.5v13m7-13v13",
  send: "M12 15V3.5M7.5 8 12 3.5 16.5 8M5 12.5V20h14v-7.5",
  tune: "M4 7.5h9m5 0h2M4 16.5h2m5 0h9M15.5 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm-7 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  bell: "M6 16.5V11a6 6 0 0 1 12 0v5.5l1.8 1.5H4.2zM10 20.5h4",
  left: "M18 20v-8a3 3 0 0 0-3-3H4.5M9.5 4l-5 5 5 5",
  right: "M6 20v-8a3 3 0 0 1 3-3h10.5M14.5 4l5 5-5 5",
  ahead: "M12 20V4.5M6.5 10 12 4.5 17.5 10",
  walk: "M13 5.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8ZM9 21l2.2-6.2L9.6 12l1.6-4.2 3.2 1.4 1.4 2.6 2.7 1M11.2 7.8 8 9.6l-.8 3.2m6.4 2.4 2 5.8"
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
