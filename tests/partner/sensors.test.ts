import { describe, expect, it } from "vitest";
import { estimateHeight, pacesToMetres } from "@/sensors/heightTrig";
import { azimuthFromShadowOffset, getSunAlignmentGuide, recommendedPanelTiltDeg, shortestSignedAngleDiff } from "@/sensors/sunAlign";

const ISB = { lat: 33.6844, lng: 73.0479 };

describe("heightTrig.estimateHeight", () => {
  it("dual_angle matches d = H/tanβ, h = H + d·tanα", () => {
    const r = estimateHeight({ method: "dual_angle", eyeHeightM: 1.5, angleToBaseDeg: 25.1, angleToTopDeg: 7.1 });
    const d = 1.5 / Math.tan((25.1 * Math.PI) / 180);
    expect(r.distanceM).toBeCloseTo(d, 1);
    expect(r.heightM).toBeCloseTo(1.5 + d * Math.tan((7.1 * Math.PI) / 180), 1);
    expect(r.heightRangeM[0]).toBeLessThan(r.heightM);
    expect(r.heightRangeM[1]).toBeGreaterThan(r.heightM);
  });
  it("accepts negative pitch for the base angle", () => {
    const a = estimateHeight({ method: "dual_angle", eyeHeightM: 1.5, angleToBaseDeg: 20, angleToTopDeg: 10 });
    const b = estimateHeight({ method: "dual_angle", eyeHeightM: 1.5, angleToBaseDeg: -20, angleToTopDeg: 10 });
    expect(b).toEqual(a);
  });
  it("band is roughly ±15–25% for a typical rooftop measurement", () => {
    const r = estimateHeight({ method: "dual_angle", eyeHeightM: 1.5, angleToBaseDeg: 15, angleToTopDeg: 12 });
    const rel = (r.heightRangeM[1] - r.heightRangeM[0]) / 2 / r.heightM;
    expect(rel).toBeGreaterThan(0.1);
    expect(rel).toBeLessThan(0.6);
  });
  it("paced_distance with top angle", () => {
    const r = estimateHeight({ method: "paced_distance", eyeHeightM: 1.5, distanceM: 6, angleToTopDeg: 10 });
    expect(r.distanceM).toBe(6);
    expect(r.heightM).toBeCloseTo(1.5 + 6 * Math.tan((10 * Math.PI) / 180), 1);
    expect(r.heightRangeM[0]).toBeLessThanOrEqual(r.heightM);
    expect(r.heightRangeM[1]).toBeGreaterThanOrEqual(r.heightM);
  });
  it("paced_distance without angle uses heightM ±20%, manual uses ±10%", () => {
    expect(estimateHeight({ method: "paced_distance", distanceM: 4, heightM: 3 }).heightRangeM).toEqual([2.4, 3.6]);
    expect(estimateHeight({ method: "manual", distanceM: 2, heightM: 1 }).heightRangeM).toEqual([0.9, 1.1]);
  });
  it("never returns NaN/Infinity and the band always contains the estimate (sweep incl. extremes)", () => {
    for (const beta of [-90, 0, 0.5, 5, 30, 60, 89, 90]) {
      for (const alpha of [-89, -30, 0, 15, 60, 85, 89]) {
        for (const H of [0, 0.4, 1.6, 3]) {
          const r = estimateHeight({ method: "dual_angle", eyeHeightM: H || undefined, angleToBaseDeg: beta, angleToTopDeg: alpha });
          for (const v of [r.heightM, r.distanceM, ...r.heightRangeM]) expect(Number.isFinite(v)).toBe(true);
          expect(r.heightRangeM[0]).toBeLessThanOrEqual(r.heightM + 1e-9);
          expect(r.heightRangeM[1]).toBeGreaterThanOrEqual(r.heightM - 1e-9);
          expect(r.heightM).toBeGreaterThan(0);
        }
      }
    }
  });
  it("pacesToMetres clamps stride and steps", () => {
    expect(pacesToMetres(8)).toBe(6);
    expect(pacesToMetres(0)).toBe(0.75);
    expect(pacesToMetres(10, 5)).toBe(12);
  });
});

describe("sunAlign", () => {
  it("solar noon on 21 Jun in Islamabad: sun due south, altitude ≈ 90 − lat + 23.44", () => {
    const g = getSunAlignmentGuide(ISB, new Date("2026-06-21T07:10:00Z"));
    expect(Math.abs(shortestSignedAngleDiff(g.sunAzimuthDeg, 180))).toBeLessThan(3);
    expect(g.sunAltitudeDeg).toBeCloseTo(90 - ISB.lat + 23.44, 0);
    expect(Math.abs(shortestSignedAngleDiff(g.shadowAzimuthDeg, 0))).toBeLessThan(3); // shadow points north
    expect(Math.abs(g.offsetFromShadowToSouthDeg)).toBeGreaterThan(177);
    expect(g.usableShadow).toBe(true);
    expect(g.recommendedAzimuthDeg).toBe(180);
  });
  it("shadow is always opposite the sun; night is not usable", () => {
    const morning = getSunAlignmentGuide(ISB, new Date("2026-12-02T04:00:00Z")); // 09:00 PKT
    expect(Math.abs(shortestSignedAngleDiff(morning.shadowAzimuthDeg, morning.sunAzimuthDeg + 180))).toBeLessThan(0.2);
    expect(morning.sunAzimuthDeg).toBeGreaterThan(90);
    expect(morning.sunAzimuthDeg).toBeLessThan(180);
    expect(getSunAlignmentGuide(ISB, new Date("2026-12-02T19:00:00Z")).usableShadow).toBe(false); // midnight PKT
  });
  it("recommended tilt ≈ 0.76 × lat, clamped 15–32", () => {
    expect(recommendedPanelTiltDeg(33.68)).toBe(26);
    expect(recommendedPanelTiltDeg(24.86)).toBe(19);
    expect(recommendedPanelTiltDeg(5)).toBe(15);
    expect(recommendedPanelTiltDeg(60)).toBe(32);
  });
  it("azimuthFromShadowOffset wraps", () => {
    expect(azimuthFromShadowOffset(0, 180)).toBe(180);
    expect(azimuthFromShadowOffset(350, 30)).toBe(20);
    expect(azimuthFromShadowOffset(10, -30)).toBe(340);
  });
});
