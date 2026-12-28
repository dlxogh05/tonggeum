import type { ReactNode } from "react";
import { Icon } from "./Icon.tsx";
import "./Stepper.css";

interface Props {
  /** 지금 값 */
  children: ReactNode;
  /** 두 단추를 누르면 어떻게 되는지 */
  less: string;
  more: string;
  onStep(direction: -1 | 1): void;
}

/** 한 걸음씩 줄이고 늘리는 칸 */
export function Stepper({ children, less, more, onStep }: Props) {
  return (
    <div className="stepper">
      <button type="button" className="icon-button" aria-label={less} onClick={() => onStep(-1)}>
        <Icon name="minus" />
      </button>
      <output>{children}</output>
      <button type="button" className="icon-button" aria-label={more} onClick={() => onStep(1)}>
        <Icon name="plus" />
      </button>
    </div>
  );
}
