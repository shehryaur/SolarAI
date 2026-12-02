/**
 * Phone accelerometer / gyroscope / compass helpers for rooftop tilt & welder checks.
 * Handles iOS 13+ HTTPS DeviceOrientationEvent.requestPermission() gracefully and falls
 * back cleanly when sensors are unavailable (e.g. desktop demo).
 */

export type OrientationPermissionState = "granted" | "denied" | "prompt" | "unsupported";

interface DeviceOrientationEventWithPermission {
  requestPermission?: () => Promise<"granted" | "denied">;
}

interface WebkitDeviceOrientationEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** True on iOS Safari where a user tap is required to unlock motion sensors. */
export function isIosOrientationPermissionRequired(): boolean {
  if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") {
    return false;
  }
  const ctor = DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
  return typeof ctor.requestPermission === "function";
}

export async function requestOrientationPermission(): Promise<OrientationPermissionState> {
  if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") {
    return "unsupported";
  }
  const ctor = DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
  if (typeof ctor.requestPermission !== "function") {
    return "granted";
  }
  try {
    const res = await ctor.requestPermission();
    return res === "granted" ? "granted" : "denied";
  } catch {
    return "denied";
  }
}

/**
 * Computes true plane inclination angle [0..90 deg] from beta/gamma when the phone
 * is laid flat on a solar rail or frame (works regardless of phone rotation on the plane).
 */
export function tiltFromBetaGamma(beta: number | null, gamma: number | null): number | null {
  if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) {
    return null;
  }
  const b = beta * DEG_TO_RAD;
  const g = gamma * DEG_TO_RAD;
  const cosNormal = Math.min(1, Math.max(-1, Math.abs(Math.cos(b) * Math.cos(g))));
  const tilt = Math.acos(cosNormal) * RAD_TO_DEG;
  return Math.round(tilt * 10) / 10;
}

/**
 * Computes elevation/depression angle relative to the horizon when holding the phone
 * upright in portrait mode to sight an obstacle base (negative beta-90) or top (positive).
 * When phone screen faces user vertically, beta ≈ 90° → sight angle = 0°.
 */
export function sightAngleFromPortraitBeta(beta: number | null): number | null {
  if (beta === null || !Number.isFinite(beta)) return null;
  const angle = Math.max(-85, Math.min(85, beta - 90));
  return Math.round(angle * 10) / 10;
}

/**
 * Reads compass heading in degrees clockwise from North if the browser provides it.
 * Note: near welded steel GI frames, magnetic compasses drift 10-40° — prefer sunAlign.ts.
 */
export function compassHeadingFromEvent(
  event: DeviceOrientationEvent,
): { headingDeg: number; method: "compass_true" | "compass_magnetic" } | null {
  const webkitEvt = event as WebkitDeviceOrientationEvent;
  if (
    typeof webkitEvt.webkitCompassHeading === "number" &&
    Number.isFinite(webkitEvt.webkitCompassHeading) &&
    webkitEvt.webkitCompassHeading >= 0
  ) {
    return {
      headingDeg: Math.round(((webkitEvt.webkitCompassHeading % 360) + 360) % 360),
      method: "compass_magnetic",
    };
  }
  if (typeof event.alpha === "number" && Number.isFinite(event.alpha)) {
    const heading = ((360 - event.alpha) % 360 + 360) % 360;
    return {
      headingDeg: Math.round(heading),
      method: event.absolute ? "compass_true" : "compass_magnetic",
    };
  }
  return null;
}

/** Rolling mean + std-dev tracker so the welder knows when the reading is steady. */
export class RollingTiltBuffer {
  private readonly samples: number[] = [];
  constructor(private readonly maxSamples = 20) {}

  push(value: number): { mean: number; stdDev: number; count: number; stable: boolean } {
    this.samples.push(value);
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }
    const count = this.samples.length;
    const mean = this.samples.reduce((s, v) => s + v, 0) / count;
    const variance =
      count > 1
        ? this.samples.reduce((s, v) => s + (v - mean) ** 2, 0) / (count - 1)
        : 0;
    const stdDev = Math.sqrt(variance);
    return {
      mean: Math.round(mean * 10) / 10,
      stdDev: Math.round(stdDev * 100) / 100,
      count,
      stable: count >= 6 && stdDev <= 0.6,
    };
  }

  reset(): void {
    this.samples.length = 0;
  }
}
