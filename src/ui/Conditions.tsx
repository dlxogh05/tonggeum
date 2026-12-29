import type { DayType } from "../network/format.ts";
import { formatDuration, formatTime, hours, type ServiceDay } from "../plan/clock.ts";
import type { Plan } from "../plan/plan.ts";
import "./Conditions.css";

interface Props {
  plan: Plan;
  today: ServiceDay;
  onChange(change: Partial<Pick<Plan, "day" | "deadline" | "maxWalk">>): void;
}

const DAY_NAMES: Record<DayType, string> = { weekday: "평일", saturday: "토요일", holiday: "일요일·공휴일" };
/** 고르기 전에도 늘 보이는 이름이라 좁은 화면에서 한 줄에 들어가게 줄인다. */
const TODAY_NAMES: Record<ServiceDay, string> = { ...DAY_NAMES, holiday: "휴일", late: "막차 연장" };
const DEADLINES = [22, 23, 24, 25, 26].map(hours);
const WALKS = [10 * 60, 15 * 60];

/** 어느 날 시각표로, 몇 시까지 들어가야 하고, 한 번에 얼마나 걸을 수 있는지 */
export function Conditions({ plan, today, onChange }: Props) {
  return (
    <form className="conditions">
      <select
        aria-label="시각표"
        value={plan.day ?? ""}
        onChange={(event) => onChange({ day: (event.target.value || null) as DayType | null })}
      >
        <option value="">오늘({TODAY_NAMES[today]})</option>
        {Object.entries(DAY_NAMES).map(([day, name]) => (
          <option key={day} value={day}>
            {name}
          </option>
        ))}
      </select>
      <label>
        귀가
        <select
          value={plan.deadline ?? ""}
          onChange={(event) => onChange({ deadline: event.target.value ? Number(event.target.value) : null })}
        >
          <option value="">막차까지</option>
          {DEADLINES.map((deadline) => (
            <option key={deadline} value={deadline}>
              {formatTime(deadline)}까지
            </option>
          ))}
        </select>
      </label>
      <label>
        걷기
        <select
          value={plan.maxWalk ?? ""}
          onChange={(event) => onChange({ maxWalk: event.target.value ? Number(event.target.value) : null })}
        >
          {WALKS.map((maxWalk) => (
            <option key={maxWalk} value={maxWalk}>
              {formatDuration(maxWalk)}까지
            </option>
          ))}
          <option value="">30분까지</option>
        </select>
      </label>
    </form>
  );
}
