import { z } from "zod";

/** "YYYY-MM" calendar month. */
export const YearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "expected YYYY-MM");
export type YearMonth = z.infer<typeof YearMonth>;

export const Pkr = z.number().finite();
export const Kw = z.number().finite().nonnegative();
export const Kwh = z.number().finite().nonnegative();
export const Fraction = z.number().min(0).max(1);
export const Degrees = z.number().finite();

/** Twelve values, index 0 = January. */
export const Monthly12 = z.array(z.number().finite()).length(12);
export type Monthly12 = z.infer<typeof Monthly12>;

export const Language = z.enum(["en", "ur"]);
export type Language = z.infer<typeof Language>;

/** Where a number came from — shown in the UI so users know what to trust. */
export const Provenance = z.enum([
  "bill_ocr", // read from bill photo by vision model
  "user", // typed/confirmed by user
  "table", // looked up in data/*.json
  "sensor", // phone sensor measurement
  "api", // external API (NASA POWER, Open-Meteo, OLX)
  "engine", // computed deterministically by src/engine
  "default", // fallback assumption
]);
export type Provenance = z.infer<typeof Provenance>;

/** Bilingual short message. `ur` optional so engine code can stay English-only. */
export const Msg = z.object({ en: z.string(), ur: z.string().optional() });
export type Msg = z.infer<typeof Msg>;
