import { z } from "zod";
import { Degrees, Monthly12 } from "./common";

/** Raw dual-angle measurement from the phone (sensors/heightTrig.ts). */
export const HeightMeasurement = z.object({
  method: z.enum(["dual_angle", "paced_distance", "manual"]),
  /** Phone (eye) height above the roof surface, metres. */
  eyeHeightM: z.number().positive().optional(),
  /** β: angle below horizontal to the obstacle's base. */
  angleToBaseDeg: Degrees.optional(),
  /** α: angle above horizontal to the obstacle's top. */
  angleToTopDeg: Degrees.optional(),
  /** Measured or paced distance (paced_distance/manual). */
  distanceM: z.number().positive().optional(),
  /** Manual height entry (manual). */
  heightM: z.number().positive().optional(),
});
export type HeightMeasurement = z.infer<typeof HeightMeasurement>;

export const Obstacle = z.object({
  id: z.string().max(64),
  label: z.string().max(120), // "neighbour's wall", "water tank", "tree"
  /** Direction from the array centre, degrees from true north. */
  azimuthDeg: Degrees,
  /** Angular width as seen from the array centre. */
  widthDeg: z.number().positive().max(180),
  distanceM: z.number().positive(),
  /** Height above the panel plane base (roof surface), metres. */
  heightM: z.number().positive(),
  /** Honest uncertainty band — always shown in UI. */
  heightRangeM: z.tuple([z.number().nonnegative(), z.number().nonnegative()]),
  measurement: HeightMeasurement,
  photoRef: z.string().max(300).optional(),
});
export type Obstacle = z.infer<typeof Obstacle>;

export const ShadingResult = z.object({
  /** % of monthly POA energy lost to obstacles (0–100), Jan..Dec. */
  monthlyLossPct: Monthly12,
  annualLossPct: z.number().min(0).max(100),
  /** Same, using the pessimistic end of every heightRange. */
  annualLossPctHigh: z.number().min(0).max(100),
  worstMonths: z.array(z.number().int().min(1).max(12)),
  /** Hours (local) when shade hits the array on the worst day, for the animation. */
  worstDayShadedHours: z.array(z.number().min(0).max(24)),
  obstacles: z.array(Obstacle),
});
export type ShadingResult = z.infer<typeof ShadingResult>;
