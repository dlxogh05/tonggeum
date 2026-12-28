import type { DayType } from "../network/format.ts";
import { formatTime, hours } from "../plan/clock.ts";
import type { Plan } from "../plan/plan.ts";
import "./Conditions.css";

interface Props {
  plan: Plan;
  today: DayType;
  onChange(change: Partial<Pick<Plan, "day" | "deadline">>): void;
}

const DAY_NAMES: Record<DayType, string> = { weekday: "평일", saturday: "토요일", holiday: "일요일·공휴일" };
const DEADLINES = [22, 23, 24, 25, 26].map(hours);

/** 어느 날 시각표로, 몇 시까지 들어가야 하는지 */
export function Conditions({ plan, today, onChange }: Props) {
  return (
    <form className="conditions">
      <label>
        시각표
        <select
          value={plan.day ?? ""}
          onChange={(event) => onChange({ day: (event.target.value || null) as DayType | null })}
        >
          <option value="">오늘({DAY_NAMES[today]})</option>
          {Object.entries(DAY_NAMES).map(([day, name]) => (
            <option key={day} value={day}>
              {name}
            </option>
          ))}
        </select>
      </label>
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
    </form>
  );
}
