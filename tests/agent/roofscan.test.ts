import { describe, expect, it } from "vitest";
import { facingFromLabel, obstaclesFromRoofScan, type RawRoofScan } from "@/agent/vision";
import { Obstacle } from "@/contracts";

const scan = (obstacles: Partial<RawRoofScan["obstacles"][number]>[]): RawRoofScan => ({
  shade: "some",
  notes: [],
  obstacles: obstacles.map((o) => ({ photo: 1, label: "wall", centerXPct: 50, widthPct: 20, heightAboveRoofM: 3, distanceM: 6, confidence: 0.8, ...o })),
});

describe("roof photo scan", () => {
  it("reads the facing from the label", () => {
    expect(facingFromLabel("roof:E")).toBe(90);
    expect(facingFromLabel("roof:w")).toBe(270);
    expect(facingFromLabel(undefined)).toBe(180);
  });

  it("places obstacles by photo direction and position in frame", () => {
    const obs = obstaclesFromRoofScan(scan([{ photo: 2, centerXPct: 50 }, { photo: 2, centerXPct: 100 }, { photo: 1, centerXPct: 0 }]), [90, 180, 270]);
    expect(obs.map((o) => o.azimuthDeg)).toEqual([180, 208, 62]);
    for (const o of obs) expect(Obstacle.safeParse(o).success).toBe(true);
  });

  it("keeps honest ranges, wider when unsure", () => {
    const [sure, unsure] = obstaclesFromRoofScan(scan([{ confidence: 0.9 }, { confidence: 0.3 }]), [180]);
    expect(sure.heightRangeM[0]).toBeLessThan(sure.heightM);
    expect(sure.heightRangeM[1]).toBeGreaterThan(sure.heightM);
    expect(unsure.heightRangeM[1] - unsure.heightRangeM[0]).toBeGreaterThan(sure.heightRangeM[1] - sure.heightRangeM[0]);
  });

  it("drops junk: unknown photo, below roof level, no distance", () => {
    const obs = obstaclesFromRoofScan(scan([{ photo: 5 }, { heightAboveRoofM: 0.1 }, { distanceM: 0 }, {}]), [180]);
    expect(obs).toHaveLength(1);
  });
});
