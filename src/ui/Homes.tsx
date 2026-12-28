import type { Plan } from "../plan/plan.ts";
import { MAX_FRIENDS } from "../plan/plan.ts";
import { Icon } from "./Icon.tsx";
import "./Homes.css";

interface Props {
  plan: Plan;
  onChangeMine(): void;
  onAddFriend(): void;
  onRemoveFriend(index: number): void;
}

/** 돌아가야 하는 집들. 맨 앞이 내 집이다. */
export function Homes({ plan: { mine, friends }, onChangeMine, onAddFriend, onRemoveFriend }: Props) {
  return (
    <ul className="homes-row" aria-label="집">
      {mine && (
        <li>
          <button type="button" className="mine" aria-label={`내 집 ${mine.name} 바꾸기`} onClick={onChangeMine}>
            <Icon name="house" /> {mine.name}
          </button>
        </li>
      )}
      {friends.map((friend, i) => (
        <li key={`${friend.name}${friend.place.x}`}>
          <button type="button" aria-label={`${friend.name} 집 빼기`} onClick={() => onRemoveFriend(i)}>
            {friend.name} <Icon name="close" />
          </button>
        </li>
      ))}
      {friends.length < MAX_FRIENDS && (
        <li>
          <button type="button" className="add" onClick={onAddFriend}>
            <Icon name="plus" /> 친구 집
          </button>
        </li>
      )}
    </ul>
  );
}
