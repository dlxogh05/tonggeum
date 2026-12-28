import { dataUrls } from "./data/index.ts";
import workerUrl from "./worker/worker.ts?worker&url";

/** 이번에 쓴 파일을 서비스 워커에게 알려 기기에 남긴다. 다른 요일의 시각표도 함께 받아 둔다. */
export async function keepForOffline(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
  const { active } = await navigator.serviceWorker.ready;
  const loaded = performance.getEntriesByType("resource").map(({ name }) => name);
  const needed = [...dataUrls, workerUrl].map((url) => new URL(url, location.href).href);
  active!.postMessage([...new Set([...loaded, ...needed])].filter((url) => url.startsWith(location.origin)));
}
