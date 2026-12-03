/**
 * Function signatures for modules owned by the OTHER builder (sensors, shading, quote, solar, market).
 * The agent's tools call exactly these. Change only by agreement — both sides compile against this file.
 *
 *   src/engine/shading.ts   export const computeShading: ComputeShading
 *   src/engine/quote.ts     export const auditQuote: AuditQuote
 *   src/sources/solar.ts    export const getSolarResource: GetSolarResource
 *   src/sources/market.ts   export const lookupMarket: LookupMarket
 *   src/sensors/heightTrig.ts export const estimateHeight: EstimateHeight   (pure; used server-side to re-verify)
 *
 * Rules: pure functions stay pure (no I/O, no Date.now() except via args). Source functions NEVER throw —
 * on failure they return fallback data with provenance/live flags set honestly.
 */
import type { GeoPoint, SolarResource } from "./site";
import type { HeightMeasurement, Obstacle, ShadingResult } from "./shading";
import type { Quote, QuoteAudit } from "./quote";
import type { SystemDesign } from "./scenario";
import type { MarketLookupResult, PriceCategory, PriceSnapshot } from "./market";

export type ComputeShading = (input: {
  location: GeoPoint;
  panelTiltDeg: number;
  panelAzimuthDeg: number;
  /** Frame height above roof; raises the array relative to obstacle bases. */
  structureHeightM: number;
  obstacles: Obstacle[];
  /** Use pessimistic end of each obstacle.heightRangeM. */
  pessimistic?: boolean;
  year?: number;
}) => ShadingResult;

export type AuditQuote = (
  quote: Quote,
  ctx: { snapshot: PriceSnapshot; design?: SystemDesign },
) => QuoteAudit;

export type GetSolarResource = (
  location: GeoPoint,
  opts?: { tiltDeg?: number; azimuthDeg?: number; signal?: AbortSignal },
) => Promise<SolarResource>;

export type LookupMarket = (
  query: string,
  opts?: { category?: PriceCategory; city?: string; timeoutMs?: number; signal?: AbortSignal },
) => Promise<MarketLookupResult>;

export type EstimateHeight = (m: HeightMeasurement) => {
  heightM: number;
  distanceM: number;
  heightRangeM: [number, number];
};
