import { useDeferredValue, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { toPlane, type Point } from "../network/geo.ts";
import type { Gazetteer, NamedPlace } from "../places/gazetteer.ts";
import { Icon } from "./Icon.tsx";
import { LineBadge } from "./LineBadge.tsx";
import "./PlaceSearch.css";

interface Props {
  label: string;
  /** 있으면 label은 화면에 적지 않고, 빈칸에 이 말을 보인다. */
  placeholder?: string;
  hint?: string;
  gazetteer: Gazetteer | null;
  /** 지금 있는 곳으로도 정할 수 있는지 */
  canLocate: boolean;
  onPick(found: { name: string; place: Point }): void;
  /** 있으면 그만두는 단추를 보인다. */
  onCancel?(): void;
}

const SUGGESTIONS = 7;

/** 어떤 곳을 이름이나 현재 위치로 정하는 칸 */
export function PlaceSearch({ label, placeholder, hint, gazetteer, canLocate, onPick, onCancel }: Props) {
  const id = useId();
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const query = useDeferredValue(text);
  const found = useMemo(() => gazetteer?.search(query, SUGGESTIONS) ?? [], [gazetteer, query]);
  const isOpen = found.length > 0;
  const isMissing = gazetteer !== null && query.trim() !== "" && !isOpen;

  const pick = ({ name, place }: NamedPlace) => onPick({ name, place });

  const locate = () => {
    setProblem(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const place = toPlane({ lat: coords.latitude, lon: coords.longitude });
        onPick({ name: gazetteer?.nameOf(place) ?? "현재 위치", place });
      },
      () => setProblem("위치를 알 수 없어요. 동네나 역 이름으로 찾아 주세요."),
      { timeout: 10_000, maximumAge: 60_000 }
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (text) setText("");
      else onCancel?.();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !isOpen) return;
    event.preventDefault();
    setActive((active + step + found.length) % found.length);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (isOpen) pick(found[active]);
  };

  return (
    <form className="place-search" role="search" onSubmit={onSubmit}>
      <label htmlFor={id} className={placeholder && "visually-hidden"}>
        {label}
      </label>
      <div className="field">
        <Icon name="search" />
        <input
          id={id}
          type="text"
          role="combobox"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoFocus={onCancel !== undefined}
          placeholder={placeholder ?? "동네, 역, 정류장 이름"}
          value={text}
          aria-expanded={isOpen}
          aria-controls={`${id}-list`}
          aria-activedescendant={isOpen ? `${id}-${active}` : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
            setProblem(null);
          }}
          onKeyDown={onKeyDown}
        />
        {canLocate && (
          <button type="button" className="icon-button" aria-label="현재 위치로 정하기" onClick={locate}>
            <Icon name="locate" />
          </button>
        )}
        {onCancel && (
          <button type="button" className="icon-button" aria-label="그만두기" onClick={onCancel}>
            <Icon name="close" />
          </button>
        )}

        <ul id={`${id}-list`} role="listbox" aria-label="찾은 곳" hidden={!isOpen}>
          {found.map((option, i) => (
            <li
              key={`${option.name} ${option.place.x}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(option)}
            >
              <span className="name">{option.name}</span>
              {option.lines.length > 0 ? (
                <span className="lines">
                  {option.lines.map((line) => (
                    <LineBadge key={line} line={{ name: line, kind: "지하철" }} />
                  ))}
                </span>
              ) : (
                <span className="district">{option.district}</span>
              )}
            </li>
          ))}
        </ul>
      </div>

      <p role="status">
        {problem ?? (isMissing ? "그런 이름은 찾지 못했어요. 가까운 역이나 동네 이름을 넣어 보세요." : !isOpen && hint)}
      </p>
    </form>
  );
}
