import { afterEach, describe, expect, it, vi } from "vitest";
import { MainCityDomesticSlotStrip } from "./MainCityDomesticSlotStrip";
import * as matrix from "@/net/buildQueueMatrix";
import type { MainCitySession } from "@/net/bootstrapSession";
import type { CitySceneMode } from "@/engine/mainCitySlots";

const roots: HTMLElement[] = [];
afterEach(() => { roots.splice(0).forEach(root => root.remove()); vi.restoreAllMocks(); });
function setup(mode?: () => CitySceneMode) {
  const mount = document.createElement("div"); document.body.append(mount); roots.push(mount);
  const selected = vi.fn();
  const labels = { hall: "官府", farm: "农田" };
  const session = { buildings: [{ slot_key: "hall", level: 1, upgrade_finish_at_ms: 0 }] } as MainCitySession;
  const strip = new MainCityDomesticSlotStrip(mount, labels, () => session, selected, mode);
  strip.attach();
  return { mount, selected, labels, session, strip, buttons: () => [...mount.querySelectorAll<HTMLButtonElement>("nav button")] };
}

describe("CLIENT-REPAIR-006 stable seven-slot DOM", () => {
  it("shows every city building and its live state in portrait, and follows the active city", () => {
    let mode: CitySceneMode = "inner";
    const query = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal("matchMedia", () => query);
    try {
      const { strip, session, mount, buttons, selected } = setup(() => mode);
      expect(buttons()).toHaveLength(16);
      expect(buttons()[0].textContent).toBe("官府1 级");
      expect(mount.querySelector("h2")?.textContent).toBe("内城建筑");
      expect(mount.querySelector("header span")?.textContent).toBe("已建 1 / 16");
      session.buildings.push({ slot_key: "inn", level: 0, upgrade_finish_at_ms: Date.now() + 10000 });
      strip.sync();
      expect(mount.querySelector('[data-slot-key="inn"]')?.textContent).toMatch(/客栈建造中 · 剩 0:10/);
      expect(mount.querySelector('[data-slot-key="academy"]')?.textContent).toBe("书院需官府 3 级");
      mode = "outer";
      strip.sync();
      expect(mount.querySelector("h2")?.textContent).toBe("外城资源田");
      expect(buttons().map(button => button.querySelector(".outer-plot-name")?.textContent))
        .toEqual(["农田可建造", "伐木场可建造", "采石场可建造", "铁矿可建造"]);
      buttons()[0].click();
      expect(selected).toHaveBeenCalledExactlyOnceWith("farm");
      strip.detach();
      expect(query.removeEventListener).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });
  it("shows city production, plot capacity and live construction timing on desktop", () => {
    const { strip, mount, session, buttons, selected } = setup(() => "outer");
    const [farm, lumber] = buttons();
    const start = Date.now() - 30_000;
    session.buildings.push(
      { slot_key: "farm", level: 1 },
      { slot_key: "lumber", level: 0, upgrade_started_at_ms: start, upgrade_finish_at_ms: start + 60_000 },
    );
    session.productionRates = { food: 48, wood: 0 };
    lumber.focus();
    strip.sync();
    const capacity = mount.querySelector<HTMLProgressElement>('[data-role="outer-plot-capacity"]')!;
    expect([capacity.value, capacity.max]).toEqual([1, 4]);
    expect(mount.querySelector('[data-role="outer-hall-limit"]')?.textContent).toBe("田地等级上限 1 级");
    expect(farm.querySelector('[data-role="outer-production"]')?.textContent).toBe("+48 / 小时");
    const progress = lumber.querySelector("progress")!;
    expect(progress.hidden).toBe(false);
    expect(progress.value).toBeCloseTo(0.5, 1);
    expect(document.activeElement).toBe(lumber);
    mount.querySelector<HTMLButtonElement>('[data-action="outer-open-hall"]')!.click();
    expect(selected).toHaveBeenCalledExactlyOnceWith("hall");
  });
  it("preserves all nodes, native focus, scroll and external highlight on repeated sync", () => {
    const { mount, strip, buttons } = setup();
    const initial = buttons(); const hall = initial[0]; hall.focus();
    hall.classList.add("domestic-slot-return-ring");
    const host = mount.querySelector<HTMLElement>(".main-city-slot-overlay")!; host.scrollLeft = 42;
    const mutations = vi.fn(); const observer = new MutationObserver(mutations);
    observer.observe(host, { childList: true, subtree: true });
    for (let i = 0; i < 100; i++) strip.sync();
    expect(buttons()).toEqual(initial); expect(document.activeElement).toBe(hall);
    expect(hall.classList.contains("domestic-slot-return-ring")).toBe(true);
    expect(host.scrollLeft).toBe(42); expect(observer.takeRecords()).toEqual([]); observer.disconnect();
  });
  it("updates status/labels/selection without replacing a focused or disabled button", () => {
    const { strip, buttons, session, labels, selected } = setup(); const hall = buttons()[0]; hall.focus();
    session.buildings[0].upgrade_finish_at_ms = Date.now() + 60_000; strip.sync();
    expect(hall.dataset.status).toBe("upgrading"); expect(hall.title).toBe("官府 · 升级中");
    session.buildings[0].upgrade_finish_at_ms += 30_000; strip.sync();
    labels.hall = "新官府"; strip.setSelectedSlotKey("hall");
    expect(hall.getAttribute("aria-label")).toBe("新官府 · 升级中");
    expect(hall.textContent).toBe("新官府");
    expect(hall.classList.contains("main-city-slot-overlay-cell-selected")).toBe(true);
    expect(document.activeElement).toBe(hall); expect(buttons()[0]).toBe(hall);
    hall.disabled = true; strip.sync(); hall.click(); expect(selected).not.toHaveBeenCalled();
    hall.disabled = false; hall.click(); expect(selected).toHaveBeenCalledExactlyOnceWith("hall");
    session.buildings[0].upgrade_finish_at_ms = 0; strip.sync(); expect(hall.dataset.status).not.toBe("upgrading");
    strip.setSelectedSlotKey("farm"); expect(hall.classList.contains("main-city-slot-overlay-cell-selected")).toBe(false);
  });
  it("keeps delegated listeners single across attach/sync and recreates only removed slots", () => {
    const { strip, buttons, selected } = setup(); const initial = buttons();
    strip.attach(); strip.sync(); initial[1].click(); expect(selected).toHaveBeenCalledExactlyOnceWith("farm");
    const original = matrix.buildBuildQueueSlotMatrix;
    const spy = vi.spyOn(matrix, "buildBuildQueueSlotMatrix").mockImplementation((...args) => original(...args).filter(c => c.slotKey !== "wall"));
    strip.sync(); expect(buttons()).toEqual(initial.slice(0, 6)); expect(initial[6].isConnected).toBe(false);
    spy.mockRestore(); strip.sync(); expect(buttons().slice(0, 6)).toEqual(initial.slice(0, 6)); expect(buttons()[6]).not.toBe(initial[6]);
    strip.detach(); strip.attach(); expect(buttons()).toHaveLength(7); buttons()[0].click(); expect(selected).toHaveBeenCalledTimes(2);
  });
});
