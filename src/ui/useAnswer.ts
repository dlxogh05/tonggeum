import { useEffect, useRef, useState } from "react";
import { ask } from "../worker/client.ts";
import type { Input, Output, TaskName } from "../worker/messages.ts";

export interface Answer<T extends TaskName> {
  /** output을 받은 물음. 새 답을 기다리는 동안에는 앞의 물음과 답이 남아 있다. */
  to: Input<T> | null;
  output: Output<T> | null;
  /** output이 지금 물은 것의 답인지 */
  isFresh: boolean;
  error: Error | null;
}

const NOTHING = { to: null, output: null, error: null };

/** 작업자에게 묻고 답을 기다린다. input은 내용이 바뀔 때만 새 객체여야 한다. */
export function useAnswer<T extends TaskName>(name: T, input: Input<T> | null): Answer<T> {
  const [answer, setAnswer] = useState<Omit<Answer<T>, "isFresh">>(NOTHING);
  const latest = useRef(input);
  const isAsking = useRef(false);
  useEffect(() => {
    latest.current = input;
    // 막대를 끄는 동안에는 물음이 쏟아진다. 앞의 답이 온 다음에 가장 최근 것만 묻는다.
    if (isAsking.current) return;
    const askLatest = async () => {
      isAsking.current = true;
      for (let to = latest.current; to; to = latest.current === to ? null : latest.current) {
        setAnswer(
          await ask(name, to).then(
            (output) => ({ to, output, error: null }),
            (error: Error) => ({ to, output: null, error })
          )
        );
      }
      isAsking.current = false;
    };
    askLatest();
  }, [name, input]);
  const isFresh = input !== null && answer.to === input;
  return { ...(input ? answer : NOTHING), isFresh, error: isFresh ? answer.error : null };
}
