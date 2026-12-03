import { z } from "zod";
import { Degrees, Monthly12, Provenance } from "./common";
import { Disco } from "./bill";

export const GeoPoint = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().optional(),
});
export type GeoPoint = z.infer<typeof GeoPoint>;

export const RoofType = z.enum(["rcc_flat", "tin_sloped", "other"]);
export type RoofType = z.infer<typeof RoofType>;

export const FuelType = z.enum(["petrol", "diesel", "gas"]);
export type FuelType = z.infer<typeof FuelType>;

export const Generator = z.object({
  kva: z.number().positive(),
  fuel: FuelType,
  litresPerHour: z.number().positive(),
  fuelPricePkrPerLitre: z.number().positive(),
  maintenancePkrPerYear: z.number().nonnegative().default(0),
  owned: z.boolean(), // false = considering buying one
  purchasePkr: z.number().nonnegative().optional(),
});
export type Generator = z.infer<typeof Generator>;

export const Site = z.object({
  location: GeoPoint,
  city: z.string().optional(),
  disco: Disco.optional(),
  roofType: RoofType.default("rcc_flat"),
  usableRoofAreaM2: z.number().positive().optional(),
  /** Panel facing, degrees from true north (180 = due south). */
  panelAzimuthDeg: Degrees.default(180),
  panelTiltDeg: Degrees.default(20),
  /** Elevated structure (L2/"girder") height above roof in metres — matters for shading. */
  structureHeightM: z.number().nonnegative().default(0.5),
  loadSheddingHoursPerDay: z.number().min(0).max(24).default(0),
  generator: Generator.optional(),
  /** What the household can spend upfront, PKR. Sizing and the recommendation stay within it. */
  budgetPkr: z.number().nonnegative().optional(),
});
export type Site = z.infer<typeof Site>;

/** Monthly climatology for the site. Peak sun hours = kWh/m²/day on the panel plane (or horizontal). */
export const SolarResource = z.object({
  location: GeoPoint,
  monthlyPeakSunHours: Monthly12,
  plane: z.enum(["horizontal", "tilted"]),
  tiltDeg: Degrees.optional(),
  annualAvgPeakSunHours: z.number().nonnegative(),
  source: z.enum(["nasa_power", "open_meteo", "fallback_table"]),
  provenance: Provenance,
  fetchedAt: z.string(), // ISO timestamp
});
export type SolarResource = z.infer<typeof SolarResource>;

/** What the welder screen / sensors module reports when the frame is measured. */
export const FrameMeasurement = z.object({
  tiltDeg: Degrees,
  tiltStdDevDeg: z.number().nonnegative().optional(),
  azimuthDeg: Degrees.optional(),
  azimuthMethod: z.enum(["sun_shadow", "compass_true", "compass_magnetic", "manual"]).optional(),
  measuredAt: z.string().max(40),
});
export type FrameMeasurement = z.infer<typeof FrameMeasurement>;
