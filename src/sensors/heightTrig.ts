import type { EstimateHeight, HeightMeasurement } from "@/contracts";

const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_EYE_HEIGHT_M = 1.5;
const DEFAULT_STRIDE_M = 0.75;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure dual-angle / paced-distance / manual obstacle height estimator.
 * Used both on the phone UI and server-side to re-verify sensor measurements.
 *
 * Dual-angle geometry (standing upright holding phone at eyeHeightM = H):
 *   d = H / tan(β)            (β = depression angle below horizontal to obstacle base)
 *   h = H + d * tan(α)        (α = elevation angle above horizontal to obstacle top)
 */
export const estimateHeight: EstimateHeight = (m: HeightMeasurement) => {
  const eyeHeightM = clamp(m.eyeHeightM ?? DEFAULT_EYE_HEIGHT_M, 0.4, 2.5);

  if (m.method === "dual_angle") {
    // Allow angleToBaseDeg to be passed either as positive depression (e.g. 18°) or negative pitch (-18°)
    const rawBeta = Math.abs(m.angleToBaseDeg ?? 15);
    const betaDeg = clamp(rawBeta, 1, 85);
    const alphaDeg = clamp(m.angleToTopDeg ?? 20, -80, 85);

    const calc = (H: number, beta: number, alpha: number) => {
      const d = H / Math.tan(beta * DEG_TO_RAD);
      const h = Math.max(0.1, H + d * Math.tan(alpha * DEG_TO_RAD));
      return { d, h };
    };

    const nominal = calc(eyeHeightM, betaDeg, alphaDeg);

    // Propagate realistic handheld phone sensor errors: ±2.5° tilt, ±0.1m eye height
    const low = calc(
      Math.max(0.3, eyeHeightM - 0.1),
      Math.min(85, betaDeg + 2.5),
      Math.max(-80, alphaDeg - 2.5),
    );
    const high = calc(
      eyeHeightM + 0.1,
      Math.max(1, betaDeg - 2.5),
      Math.min(85, alphaDeg + 2.5),
    );

    const heightM = clamp(nominal.h, 0.1, 150);
    // Band must always contain the (clamped) estimate, even at extreme angles.
    const minH = Math.min(heightM, Math.max(0.1, Math.min(low.h, nominal.h * 0.85)));
    const maxH = Math.max(heightM, Math.min(180, Math.max(high.h, nominal.h * 1.15)));

    return {
      distanceM: round2(clamp(nominal.d, 0.3, 250)),
      heightM: round2(heightM),
      heightRangeM: [round2(minH), round2(maxH)],
    };
  }

  if (m.method === "paced_distance") {
    const distanceM = clamp(m.distanceM ?? 5, 0.5, 250);
    let heightM: number;
    if (typeof m.angleToTopDeg === "number") {
      const alphaDeg = clamp(m.angleToTopDeg, -80, 85);
      heightM = Math.max(0.1, eyeHeightM + distanceM * Math.tan(alphaDeg * DEG_TO_RAD));
      const lowH = Math.max(
        0.1,
        Math.max(0.3, eyeHeightM - 0.1) + distanceM * 0.8 * Math.tan(Math.max(-80, alphaDeg - 2) * DEG_TO_RAD),
      );
      const highH = Math.max(
        heightM * 1.15,
        eyeHeightM + 0.1 + distanceM * 1.2 * Math.tan(Math.min(85, alphaDeg + 2) * DEG_TO_RAD),
      );
      return {
        distanceM: round2(distanceM),
        heightM: round2(clamp(heightM, 0.1, 150)),
        heightRangeM: [round2(Math.min(lowH, heightM * 0.85)), round2(Math.min(180, highH))],
      };
    }
    heightM = clamp(m.heightM ?? 2.5, 0.1, 150);
    return {
      distanceM: round2(distanceM),
      heightM: round2(heightM),
      heightRangeM: [round2(Math.max(0.1, heightM * 0.8)), round2(heightM * 1.2)],
    };
  }

  // manual
  const distanceM = clamp(m.distanceM ?? 5, 0.5, 250);
  const heightM = clamp(m.heightM ?? 2.5, 0.1, 150);
  return {
    distanceM: round2(distanceM),
    heightM: round2(heightM),
    heightRangeM: [round2(Math.max(0.1, heightM * 0.9)), round2(heightM * 1.1)],
  };
};

/** Converts paced steps to metres (default Pakistani adult stride ~0.75m). */
export function pacesToMetres(steps: number, strideM = DEFAULT_STRIDE_M): number {
  const safeSteps = Math.max(1, steps);
  const safeStride = clamp(strideM, 0.4, 1.2);
  return round2(safeSteps * safeStride);
}
