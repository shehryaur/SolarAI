import { describe, expect, it } from "vitest";
import { extractNumbers, isGrounded } from "@/engine/verify";

describe("summary number grounding", () => {
  it("parses commas, decimals and Urdu digits", () => {
    expect(extractNumbers("Rs 1,240,000 and 3.5 years")).toEqual([1240000, 3.5]);
    expect(extractNumbers("۶۱۱٬۷۱۵ روپے")).toEqual([611715]);
  });
  it("accepts rounding the writer made, rejects invented numbers", () => {
    const pool = [611715, 0.4917, 2.46];
    expect(isGrounded(611715, pool)).toBe(true);
    expect(isGrounded(612000, pool)).toBe(true); // visibly rounded, within 1%
    expect(isGrounded(2.5, pool)).toBe(true); // 2.46 written as 2.5
    expect(isGrounded(650000, pool)).toBe(false);
    expect(isGrounded(987654, pool)).toBe(false);
    expect(isGrounded(6, pool)).toBe(true); // small counts are allowed
  });
});
