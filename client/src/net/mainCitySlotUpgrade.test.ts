import { describe, expect, it } from "vitest";
import {
  formatSlotOverlayLabel,
  formatUpgradeRemainingAbbrev,
  queueBuildRowDomId,
  upgradeProgressRatio,
} from "@/net/mainCitySlotUpgrade";

describe("mainCitySlotUpgrade", () => {
  const now = 1_700_000_000_000;

  it("maps slot_key to queue build row dom id", () => {
    expect(queueBuildRowDomId("farm")).toBe("queue-build-row-farm");
    expect(queueBuildRowDomId("hall")).toBe("queue-build-row-hall");
  });

  it("formatSlotOverlayLabel shows Lv only when idle (upgrade_finish_at_ms=0)", () => {
    expect(formatSlotOverlayLabel({ level: 4, upgrade_finish_at_ms: 0 }, now)).toBe("Lv4");
    expect(formatSlotOverlayLabel({ level: 2 }, now)).toBe("Lv2");
    expect(formatSlotOverlayLabel(undefined, now)).toBe("Lv0");
  });

  it("formatSlotOverlayLabel appends ETA while upgrade in progress", () => {
    expect(formatSlotOverlayLabel({ level: 3, upgrade_finish_at_ms: now + 90_000 }, now)).toBe(
      "Lv3 · 1:30",
    );
    expect(formatSlotOverlayLabel({ level: 1, upgrade_finish_at_ms: now - 1 }, now)).toBe("Lv1");
  });

  it("abbreviates upgrade remaining like formatUpgradeRemaining without 剩 prefix", () => {
    expect(formatUpgradeRemainingAbbrev(now + 90_000, now)).toBe("1:30");
    expect(formatUpgradeRemainingAbbrev(now + 3_700_000, now)).toBe("1:01:40");
    expect(formatUpgradeRemainingAbbrev(now - 1, now)).toBeNull();
  });


  it("uses the actual start on first render, refresh and speedup", () => {
    const building = { upgrade_started_at_ms: now, upgrade_finish_at_ms: now + 120_000 };
    expect(upgradeProgressRatio(building, now)).toBe(0);
    expect(upgradeProgressRatio(building, now + 30_000)).toBe(0.25);
    expect(upgradeProgressRatio({ ...building }, now + 60_000)).toBe(0.5);
    expect(upgradeProgressRatio({ ...building, upgrade_finish_at_ms: now + 60_000 }, now + 30_000)).toBe(0.5);
    expect(upgradeProgressRatio(building, now + 120_000)).toBe(1);
  });

  it("has no numeric progress on old snapshots with unknown start", () => {
    expect(upgradeProgressRatio({ upgrade_finish_at_ms: now + 90_000 }, now)).toBeNull();
    expect(upgradeProgressRatio({ upgrade_started_at_ms: now, upgrade_finish_at_ms: now }, now)).toBeNull();
  });
});
