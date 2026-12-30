/* 한 번 연 화면을 기기에 남겨 두어, 전파가 닿지 않는 지하에서도 열리게 한다. */

const CACHE = "tonggeum";
const PAGE = self.registration.scope;
/** 실시간 정보는 남겨 두지 않는다. */
const LIVE = `${PAGE}api/`;
/** 신호가 약해 이만큼 기다려도 답이 없으면 남겨 둔 화면을 연다. */
const PATIENCE_MS = 3000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(PAGE) || request.url.startsWith(LIVE)) return;
  event.respondWith(request.mode === "navigate" ? openPage(request) : openFile(request));
});

/** 문서는 새것부터 찾는다. */
async function openPage(request) {
  const kept = await caches.match(PAGE);
  if (!kept) return fetch(request);
  return fetch(request, { signal: AbortSignal.timeout(PATIENCE_MS) }).catch(() => kept);
}

/** 나머지 파일은 이름에 내용의 해시가 붙어 있어 바뀌는 일이 없다. 해시가 없는 골목 자료는 다음에 열 때 지워지고 새로 받는다. */
async function openFile(request) {
  const kept = await caches.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

/** 화면이 다 열리면 쓴 파일의 주소를 보내온다. 모두 받아 둔 뒤에 문서를 바꾸고 지난 판을 지운다. */
self.addEventListener("message", (event) => event.waitUntil(keep(event.data)));

async function keep(urls) {
  const cache = await caches.open(CACHE);
  const kept = (await cache.keys()).map(({ url }) => url);
  await cache.addAll(urls.filter((url) => !kept.includes(url)));
  await cache.add(PAGE);
  const old = kept.filter((url) => url !== PAGE && !urls.includes(url));
  await Promise.all(old.map((url) => cache.delete(url)));
}
