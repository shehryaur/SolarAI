import { describe, expect, it } from "vitest";
import { roofScanFromFrames, type RawFrameScan } from "@/agent/vision";
import { Obstacle } from "@/contracts";

const raw = (obstacles: Partial<RawFrameScan["obstacles"][number]>[]): RawFrameScan => ({
  shade: "some",
  notes: [],
  obstacles: obstacles.map((o) => ({ frame: 1, label: "water tank", box: { x: 40, y: 30, w: 20, h: 30 }, heightAboveRoofM: 1.2, distanceM: 4, confidence: 0.8, ...o })),
});

describe("roof video frames", () => {
  it("uses the compass heading of each frame", () => {
    const r = roofScanFromFrames(raw([{ frame: 1 }, { frame: 2, box: { x: 80, y: 20, w: 20, h: 40 } }]), [90, 200]);
    expect(r.obstacles[0].azimuthDeg).toBe(90); // centred in an east-facing frame
    expect(r.obstacles[1].azimuthDeg).toBe(222); // right edge of a 200° frame (+22°)
    for (const o of r.obstacles) expect(Obstacle.safeParse(o).success).toBe(true);
  });

  it("defaults frames without a heading to south", () => {
    expect(roofScanFromFrames(raw([{}]), [undefined]).obstacles[0].azimuthDeg).toBe(180);
  });

  it("returns a drawable box per kept obstacle, clamped to the frame", () => {
    const r = roofScanFromFrames(raw([{ box: { x: 90, y: 95, w: 40, h: 40 } }, { heightAboveRoofM: 0 }]), [180]);
    expect(r.boxes).toHaveLength(1);
    const b = r.boxes[0];
    expect(b.obstacleId).toBe(r.obstacles[0].id);
    expect(b.xPct + b.wPct).toBeLessThanOrEqual(100);
    expect(b.yPct + b.hPct).toBeLessThanOrEqual(100);
    expect(b.heightM).toBe(1.2);
  });
});
