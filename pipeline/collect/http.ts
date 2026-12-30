import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const RETRIES = 5;

/** 환경 변수에 넣은 인증키. 붙여 넣을 때 끝에 줄바꿈이 딸려 오기도 한다. */
export const keyOf = (name: string) => (process.env[name] ?? "").trim();

interface FetchOptions extends RequestInit {
  /** 응답은 200인데 본문에 오류가 적혀 오는 API가 많다. 본문이 잘못됐으면 던진다. */
  verify?: (text: string) => void;
  /** 본문의 글자 부호. 적지 않으면 utf-8 */
  encoding?: string;
}

/** 공공 API는 바쁠 때 5xx나 "세션이 없다"는 응답을 준다. 10초 넘게 그러기도 해서, 두 배씩 더 쉬었다가 다시 부른다. */
export async function fetchText(url: string | URL, { verify, encoding, ...init }: FetchOptions = {}): Promise<string> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000), ...init });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = new TextDecoder(encoding).decode(await response.arrayBuffer());
      verify?.(text);
      return text;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
  // 주소에는 인증키가 들어 있으므로 호스트만 남긴다.
  throw new Error(`${new URL(url).host}: ${lastError instanceof Error ? lastError.message : lastError}`);
}

export async function save(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

/** 이미 받아 둔 파일은 건너뛴다. 중간에 끊겨도 같은 명령을 다시 돌리면 이어서 받는다. */
export async function saveOnce(path: string, load: () => Promise<string>): Promise<"saved" | "cached"> {
  if (existsSync(path)) return "cached";
  await save(path, await load());
  return "saved";
}

/** items를 동시에 limit개씩 처리한다. 하나가 실패해도 나머지는 끝까지 돈다. */
export async function eachLimit<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>
): Promise<{ item: T; error: Error }[]> {
  const failures: { item: T; error: Error }[] = [];
  const queue = items.values();
  const lane = async () => {
    for (const item of queue) {
      try {
        await work(item);
      } catch (error) {
        failures.push({ item, error: error as Error });
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, lane));
  return failures;
}
