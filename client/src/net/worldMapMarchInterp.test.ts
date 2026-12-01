import { describe, expect, it } from "vitest";
import {
  marchInterpolatedTile,
  nextMarchRefreshDelay,
  worldMapMarchNeedsAnimation,
} from "@/net/worldMapMarchInterp";

const outbound = {
  from_x: 10,
  from_y: 10,
  to_x: 30,
  to_y: 40,
  phase: 2,
  depart_at_ms: 100_000,
  arrive_at_ms: 110_000,
};

const returning = {
  ...outbound,
  phase: 4,
  return_start_at_ms: 110_000,
  return_finish_at_ms: 120_000,
  return_start_progress: 1,
};

describe("world map marches", () => {
  it("uses actual travel time on short outbound routes and stops at the destination", () => {
    expect(marchInterpolatedTile(outbound, 105_000)).toMatchObject({ x: 20, y: 25, remainingSec: 5 });
    expect(marchInterpolatedTile(outbound, 115_000)).toMatchObject({ x: 30, y: 40, remainingSec: null });
    expect(worldMapMarchNeedsAnimation([outbound], 110_000)).toBe(false);
  });

  it("points the return route toward home and uses the return deadline", () => {
    expect(marchInterpolatedTile(returning, 112_500)).toMatchObject({
      fromX: 30, fromY: 40, toX: 10, toY: 10, x: 25, y: 32.5, remainingSec: 8,
    });
    expect(marchInterpolatedTile(returning, 120_000)).toMatchObject({ x: 10, y: 10, remainingSec: null });
  });

  it("turns at the saved recall position even when an accelerated return finishes before outbound arrival", () => {
    const recalled = {
      ...returning,
      return_start_at_ms: 104_000,
      return_start_progress: 0.4,
      return_finish_at_ms: 106_000,
    };
    expect(marchInterpolatedTile(recalled, 104_000)).toMatchObject({ x: 18, y: 22, remainingSec: 2 });
    expect(marchInterpolatedTile(recalled, 105_000)).toMatchObject({
      fromX: 18, fromY: 22, toX: 10, toY: 10, x: 14, y: 16, remainingSec: 1,
    });
    expect(marchInterpolatedTile({ ...recalled, return_start_progress: 0 }, 105_000))
      .toMatchObject({ x: 10, y: 10 });
  });

  it("keeps pending, arrived and returned troops stationary", () => {
    for (const [phase, x, y] of [[1, 10, 10], [3, 30, 40], [5, 10, 10]]) {
      const march = { ...outbound, phase };
      expect(marchInterpolatedTile(march, 105_000)).toMatchObject({ x, y, remainingSec: null });
      expect(worldMapMarchNeedsAnimation([march], 105_000)).toBe(false);
    }
  });

  it("shows the known ETA without inventing a departure time for older replies", () => {
    const legacy = { ...outbound, depart_at_ms: 0 };
    expect(marchInterpolatedTile(legacy, 105_000)).toMatchObject({ x: 10, y: 10, remainingSec: 5 });
    expect(marchInterpolatedTile({ ...returning, return_finish_at_ms: 0 }, 105_000))
      .toMatchObject({ remainingSec: null });
  });

  it("refreshes active routes by the first deadline and stops polling when the viewport is empty", () => {
    expect(nextMarchRefreshDelay([outbound, returning], 108_000)).toBe(2000);
    expect(nextMarchRefreshDelay([outbound], 111_000)).toBe(1000);
    expect(nextMarchRefreshDelay([{ ...outbound, arrive_at_ms: 200_000 }], 100_000)).toBe(15000);
    expect(nextMarchRefreshDelay([], 105_000)).toBe(null);
    expect(worldMapMarchNeedsAnimation([returning], 119_000)).toBe(true);
  });
});
