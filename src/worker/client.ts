import workerUrl from "./worker.ts?worker&url";
import type { Input, Output, TaskName, TaskRequest, TaskResponse } from "./messages.ts";

interface Waiting {
  resolve(output: Output<TaskName>): void;
  reject(error: Error): void;
}

const worker = new Worker(workerUrl, { type: "module" });
const waiting = new Map<number, Waiting>();
let nextId = 0;

worker.onmessage = ({ data }: MessageEvent<TaskResponse>) => {
  const { resolve, reject } = waiting.get(data.id)!;
  waiting.delete(data.id);
  if ("error" in data) reject(new Error(data.error));
  else resolve(data.output);
};

/** 계산을 작업자에게 맡긴다. 화면은 그동안 멈추지 않는다. */
export function ask<T extends TaskName>(name: T, input: Input<T>): Promise<Output<T>> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as Waiting["resolve"], reject });
    worker.postMessage({ id, name, input } satisfies TaskRequest<T>);
  });
}
