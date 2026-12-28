import { useEffect, useState } from "react";
import { ask } from "../worker/client.ts";
import type { Input, Output, TaskName } from "../worker/messages.ts";

export interface Answer<T extends TaskName> {
  /** 가장 최근에 받은 답. 새 답을 기다리는 동안에는 앞의 답이 남아 있다. */
  output: Output<T> | null;
  /** output이 지금 물은 것의 답인지 */
  isFresh: boolean;
  error: Error | null;
}

/** 작업자에게 묻고 답을 기다린다. input은 내용이 바뀔 때만 새 객체여야 한다. */
export function useAnswer<T extends TaskName>(name: T, input: Input<T> | null): Answer<T> {
  const [answer, setAnswer] = useState<{ to: Input<T>; output: Output<T> | null; error: Error | null } | null>(null);
  useEffect(() => {
    if (!input) return;
    let isCurrent = true;
    ask(name, input).then(
      (output) => isCurrent && setAnswer({ to: input, output, error: null }),
      (error: Error) => isCurrent && setAnswer({ to: input, output: null, error })
    );
    return () => {
      isCurrent = false;
    };
  }, [name, input]);
  return {
    output: input && answer ? answer.output : null,
    isFresh: answer !== null && answer.to === input,
    error: answer?.to === input ? answer.error : null
  };
}
