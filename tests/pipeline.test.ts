import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { traceRun } from "../pipeline/build/busRun.ts";
import { parseClock, parseFirst, parseLast } from "../pipeline/build/clock.ts";
import { assertNotShrunk } from "../pipeline/build/guard.ts";
import { refreshBus } from "../pipeline/build/regionalBus.ts";
import type { Schedule } from "../pipeline/build/schedule.ts";
import type { LineKind, TimetableFile } from "../src/network/format.ts";

describe("원본의 시각 읽기", () => {
  it("여러 가지로 적힌 시각을 분으로 바꾼다", () => {
    expect(parseClock("23:41")).toBe(1421);
    expect(parseClock("2341")).toBe(1421);
    expect(parseClock(615)).toBe(375);
    expect(parseClock("24:10:30")).toBe(1450);
    expect(parseClock(":")).toBeNull();
    expect(parseClock(undefined)).toBeNull();
  });

  it("새벽의 막차는 전날에 이어서 센다", () => {
    expect(parseLast("00:30")).toBe(24 * 60 + 30);
    expect(parseLast("23:30")).toBe(23 * 60 + 30);
    expect(parseFirst("04:10")).toBe(250);
  });
});

describe("정류장 시각으로 막차 한 대 되살리기", () => {
  const expected = [0, 3, 6, 9, 12];

  it("빈칸은 사이를 채우고, 엉뚱한 시각은 버린다", () => {
    expect(traceRun([1400, 1403, null, 1409, 1412], expected)).toEqual({ start: 1400, minutes: [0, 3, 6, 9, 12] });
    expect(traceRun([1400, 1403, 1290, 1409, 1412], expected)).toEqual({ start: 1400, minutes: [0, 3, 6, 9, 12] });
  });

  it("맞는 시각이 절반도 안 되면 믿지 않는다", () => {
    expect(traceRun([1400, null, null, null, 1412], expected)).toBeNull();
  });
});

describe("새 자료로 바꾸기 전에", () => {
  const withLines = (counts: Partial<Record<LineKind, number>>): TimetableFile => ({
    timetables: [],
    frequencies: [],
    lines: Object.entries(counts).flatMap(([kind, count]) =>
      Array.from({ length: count }, (_, i) => ({ name: `${i}`, kind: kind as LineKind }))
    )
  });

  it("노선 몇 개가 없어지거나 늘어난 것은 넘어간다", () => {
    expect(() => assertNotShrunk(withLines({ 간선: 100, 마을: 50 }), withLines({ 간선: 95, 마을: 60 }))).not.toThrow();
  });

  it("한 종류라도 눈에 띄게 줄면 멈춘다", () => {
    const before = withLines({ 간선: 100, 마을: 50 });
    expect(() => assertNotShrunk(before, withLines({ 간선: 100, 마을: 40 }))).toThrow("마을 노선이 50개에서 40개로");
    expect(() => assertNotShrunk(before, withLines({ 간선: 100 }))).toThrow("마을");
  });
});

describe("지역마다 따로 새로 고치기", () => {
  it("원본을 받지 못한 지역은 지난번 시각표와 그때 날짜를 그대로 쓴다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tonggeum-"));
    const rawFile = join(dir, "routes.json");
    const scheduleFile = join(dir, "schedules", "bus.json");
    const schedule: Schedule = {
      stops: [{ id: "1", name: "집앞", lat: 37.5, lon: 127 }],
      frequencies: [],
      trains: []
    };
    const collectedAt = new Date("2026-12-28T22:00:00+09:00");
    await writeFile(rawFile, "");
    await utimes(rawFile, collectedAt, collectedAt);

    const built = await refreshBus(rawFile, scheduleFile, async () => schedule);
    expect(built).toEqual({ collectedOn: "2026-12-28", ...schedule });

    await rm(rawFile);
    const kept = await refreshBus(rawFile, scheduleFile, () => Promise.reject(new Error("없는 원본을 읽었다")));
    expect(kept).toEqual(built);
    await rm(dir, { recursive: true });
  });
});
