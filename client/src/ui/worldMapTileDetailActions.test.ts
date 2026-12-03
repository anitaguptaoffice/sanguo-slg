import { describe, expect, it } from "vitest";
import {
  buildWorldMapTileActionSpecs,
  worldMapActionDataAction,
} from "@/ui/worldMapTileDetailActions";

describe("worldMapTileDetailActions", () => {
  it("maps huangjin actions to primary attack and scout secondary", () => {
    const { primary, secondary } = buildWorldMapTileActionSpecs(
      ["查看详情", "讨伐掠夺"],
      { npcHuangjin: true },
    );
    expect(primary.kind).toBe("march-attack");
    expect(primary.marchPurpose).toBe(1);
    expect(secondary.some((s) => s.kind === "march-scout")).toBe(true);
    expect(worldMapActionDataAction(primary.kind)).toBe("world-map-march");
  });

  it("prefers occupy over loot for wild tiles", () => {
    const { primary } = buildWorldMapTileActionSpecs(["查看详情", "占领", "掠夺"]);
    expect(primary.kind).toBe("march-occupy");
    expect(primary.marchPurpose).toBe(4);
  });

  it("uses management and gathering for an owned wild field", () => {
    const { primary, secondary } = buildWorldMapTileActionSpecs(["查看详情", "派遣驻军", "采集寻宝", "放弃野地"], { ownCity: true });
    expect(primary.kind).toBe("open-world-gather");
    expect(secondary.map((action) => action.kind)).toEqual(["open-world-panel"]);
    expect(worldMapActionDataAction("open-world-gather")).toBe("world-map-open-world");
  });
});
