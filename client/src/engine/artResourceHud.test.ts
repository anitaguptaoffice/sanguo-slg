import { describe, expect, it, vi } from "vitest";
import type { AssetLoader } from "@/engine/AssetLoader";
import {
  appendHudResourceStrip,
  CLIENT_032_WIRED_ASSET_IDS,
  readHudResourceStripExpanded,
  restoreHudResourceStripExpanded,
  wireHudResourceSweep,
} from "@/engine/artResourceHud";

describe("appendHudResourceStrip", () => {
  it("lists CLIENT-032 wired manifest asset ids", () => {
    expect(CLIENT_032_WIRED_ASSET_IDS).toEqual([
      "res.icon.food.v1",
      "res.icon.wood.v1",
      "res.icon.stone.v1",
      "res.icon.iron.v1",
      "ui.panel.default.v1",
    ]);
  });

  it("uses img icons when assets resolve", () => {
    const hud = document.createElement("div");
    const img = document.createElement("img");
    const assets = {
      getImageForAsset: vi.fn((id: string) =>
        id.startsWith("res.icon.") ? { img, meta: {}, scale: 1 as const } : undefined,
      ),
    } as unknown as AssetLoader;
    appendHudResourceStrip(hud, { food: 100, wood: 2, iron: 3, stone: 4, gold: 9 }, assets);
    const strip = hud.querySelector('[data-role="hud-resources"]');
    expect(strip).toBeTruthy();
    expect(strip?.querySelectorAll("img.hud-resource-icon").length).toBe(4);
    expect(Array.from(strip!.querySelectorAll(".hud-resource-label"), node => node.textContent))
      .toEqual(["粮草", "木材", "铁锭", "石料", "黄金"]);
    expect(strip?.querySelector('[data-resource="gold"] .hud-resource-amount')?.textContent).toBe("9");
  });

  it("wires resource sweep on hover/focus and omits permanent production row", () => {
    const hud = document.createElement("div");
    const assets = { getImageForAsset: vi.fn(() => undefined) } as unknown as AssetLoader;
    appendHudResourceStrip(hud, { food: 100, wood: 2000 }, assets, { food: 120, wood: 100, iron: 40, stone: 80 });
    expect(hud.querySelector('[data-role="hud-production-rates"]')).toBeNull();
    const strip = hud.querySelector('[data-role="hud-resources"]') as HTMLElement;
    const sweep = strip.querySelector('[data-role="hud-resource-sweep"]');
    expect(sweep?.querySelector('[data-resource-breakdown="food"] strong')?.textContent).toBe("100");
    expect(sweep?.querySelector('[data-resource-breakdown="food"] .hud-resource-income')?.textContent).toBe("+120 / 小时");
    expect(strip.getAttribute("title")).toContain("木 2,000 +100/h");
    expect(strip.tabIndex).toBe(0);
  });

  it("degrades sweep to balances when production_rates missing", () => {
    const strip = document.createElement("span");
    wireHudResourceSweep(strip, undefined, { food: 50, wood: 1 });
    expect(strip.querySelector('[data-resource-breakdown="food"] strong')?.textContent).toBe("50");
    expect(strip.querySelector(".hud-resource-income")).toBeNull();
  });

  it("restores click-expanded state after HUD rebuild (CLIENT-148)", () => {
    const hud = document.createElement("div");
    const assets = { getImageForAsset: vi.fn(() => undefined) } as unknown as AssetLoader;
    appendHudResourceStrip(hud, { food: 1 }, assets);
    const strip = hud.querySelector('[data-role="hud-resources"]') as HTMLElement;
    strip.classList.add("hud-resource-expanded");
    expect(readHudResourceStripExpanded(hud)).toBe(true);
    hud.replaceChildren();
    appendHudResourceStrip(hud, { food: 99 }, assets);
    expect(readHudResourceStripExpanded(hud)).toBe(false);
    restoreHudResourceStripExpanded(hud, true);
    expect(readHudResourceStripExpanded(hud)).toBe(true);
    expect(hud.querySelector('[data-resource-breakdown="food"] strong')?.textContent).toBe("99");
  });

  it("falls back to label text when icons missing", () => {
    const hud = document.createElement("div");
    const assets = { getImageForAsset: vi.fn(() => undefined) } as unknown as AssetLoader;
    appendHudResourceStrip(hud, { food: 1, gold: 2 }, assets);
    const strip = hud.querySelector('[data-role="hud-resources"]');
    expect(strip?.querySelector("img")).toBeNull();
    expect(strip?.querySelector('[data-resource="food"]')?.textContent).toBe("粮草 1");
    expect(strip?.querySelector('[data-resource="gold"] .hud-resource-amount')?.textContent).toBe("2");
  });
});
