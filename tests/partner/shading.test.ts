import { afterEach, describe, expect, it, vi } from "vitest";
import type { Obstacle } from "@/contracts";
import { computeShading } from "@/engine/shading";

const ISB = { lat: 33.6844, lng: 73.0479 };
const base = { location: ISB, panelTiltDeg: 25, panelAzimuthDeg: 180, year: 2026 };
const obs = (o: Partial<Obstacle>): Obstacle => ({
  id: "o",
  label: "wall",
  azimuthDeg: 180,
  widthDeg: 120,
  distanceM: 2,
  heightM: 3,
  heightRangeM: [2.7, 3.3],
  measurement: { method: "manual", heightM: 3, distanceM: 2 },
  ...o,
});

afterEach(() => vi.useRealTimers());

describe("computeShading", () => {
  it("no obstacles → no loss", () => {
    const r = computeShading({ ...base, structureHeightM: 0.5, obstacles: [] });
    expect(r.annualLossPct).toBe(0);
    expect(r.monthlyLossPct.every((v) => v === 0)).toBe(true);
  });
  it("a tall south wall shades more in winter than in summer", () => {
    const r = computeShading({ ...base, structureHeightM: 0.5, obstacles: [obs({ heightM: 4, heightRangeM: [3.6, 4.4], distanceM: 3 })] });
    expect(r.annualLossPct).toBeGreaterThan(0);
    expect(r.monthlyLossPct[11]).toBeGreaterThan(r.monthlyLossPct[5]);
    expect(r.worstMonths.some((m) => [11, 12, 1].includes(m))).toBe(true);
    expect(r.monthlyLossPct.every((v) => v >= 0 && v <= 100)).toBe(true);
  });
  it("an elevated frame clears a low parapet that a ground-level frame does not", () => {
    const parapet = obs({ heightM: 1.0, heightRangeM: [0.9, 1.1], distanceM: 1.5 });
    const low = computeShading({ ...base, structureHeightM: 0.3, obstacles: [parapet] });
    const high = computeShading({ ...base, structureHeightM: 1.2, obstacles: [parapet] });
    expect(low.annualLossPct).toBeGreaterThan(0);
    expect(high.annualLossPct).toBe(0);
  });
  it("pessimistic bound uses heightRangeM[1] and is never below nominal", () => {
    const o = obs({ heightM: 2, heightRangeM: [1.6, 3.2], distanceM: 4, azimuthDeg: 210, widthDeg: 40 });
    const r = computeShading({ ...base, structureHeightM: 0.5, obstacles: [o] });
    expect(r.annualLossPctHigh).toBeGreaterThanOrEqual(r.annualLossPct);
    const tall = computeShading({ ...base, structureHeightM: 0.5, obstacles: [{ ...o, heightM: 3.2 }] });
    expect(r.annualLossPctHigh).toBeCloseTo(tall.annualLossPct, 5);
  });
  it("obstacle north of the array never shades a south-facing array", () => {
    const r = computeShading({ ...base, structureHeightM: 0.5, obstacles: [obs({ azimuthDeg: 0, widthDeg: 60, heightM: 5, heightRangeM: [4, 6] })] });
    expect(r.annualLossPct).toBe(0);
  });
  it("is deterministic and independent of the wall clock", () => {
    const input = { ...base, structureHeightM: 0.5, obstacles: [obs({ heightM: 3.5, heightRangeM: [3, 4] as [number, number] })] };
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    const a = computeShading(input);
    vi.setSystemTime(new Date("2026-07-15T12:00:00Z"));
    const b = computeShading(input);
    expect(a).toEqual(b);
  });
});
