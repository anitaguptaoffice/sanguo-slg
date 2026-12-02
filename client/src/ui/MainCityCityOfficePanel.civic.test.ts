import { describe, expect, it, vi } from "vitest";
import { MainCityCityOfficePanel } from "./MainCityCityOfficePanel";

function setup() {
  const root = document.createElement("div");
  root.innerHTML = '<div data-role="building-scroll"></div>';
  const onCivicDecree = vi.fn();
  const panel = new MainCityCityOfficePanel({ onAppoint: vi.fn(), onClear: vi.fn(), onCivicDecree });
  panel.mountInto(root);
  panel.setVisibleForHallSlot("hall");
  const tab = (view: string) => root.querySelector<HTMLButtonElement>(`[data-hall-view="${view}"]`)!;
  const button = (decree: string) => root.querySelector<HTMLButtonElement>(`[data-action="decree-${decree}"]`)!;
  const edit = (field: string, value: string) => {
    const input = root.querySelector<HTMLInputElement>(`[data-field="civic-${field}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return { root, panel, onCivicDecree, tab, button, edit };
}

describe("city civic panel", () => {
  it("keeps the hall views separate and reflects actual city conditions", () => {
    const { root, panel, tab } = setup();
    const civic = root.querySelector<HTMLElement>('[data-role="city-civic-section"]')!;
    expect(civic.hidden).toBe(true);
    tab("civic").click();
    expect(civic.hidden).toBe(false);
    expect(tab("civic").getAttribute("aria-pressed")).toBe("true");
    panel.setCivicView({
      name: "新野", population: 1600, population_cap: 2000, morale: 82, tax_rate: 10,
      work_rate: 100, effective_work_rate: 80, idle_population: 1100, troops: 120,
      food_upkeep_per_hour: 12, gold_per_hour: 16, gold: 240, target_morale: 80,
      pacify_gold_cost: 100, pacify_morale_gain: 15, levy_resource_gain: 800, levy_morale_loss: 10,
    });
    const readMeter = (id: string) => {
      const meter = root.querySelector<HTMLProgressElement>(`[data-civic-meter="${id}"]`)!;
      return [meter.value, meter.max];
    };
    expect(readMeter("population")).toEqual([1600, 2000]);
    expect(readMeter("morale")).toEqual([82, 100]);
    expect(readMeter("work")).toEqual([80, 100]);
    expect(civic.textContent).toContain("设为 100% · 人手不足");
    expect(civic.textContent).toContain("+16 金");
    expect(civic.textContent).toContain("粮食、木材各 +800");
    tab("chief").click();
    expect(civic.hidden).toBe(true);
  });

  it("validates drafts, serializes decrees, and preserves an unsaved rate during refresh", async () => {
    const { panel, tab, button, edit, onCivicDecree } = setup();
    tab("civic").click();
    panel.setCivicView({ name: "主城", tax_rate: 10, work_rate: 100 });
    edit("tax", "");
    expect(button("tax").disabled).toBe(true);
    edit("tax", "31");
    expect(button("tax").disabled).toBe(true);
    edit("tax", "25");
    edit("work", "70");
    let done!: () => void;
    onCivicDecree.mockReturnValueOnce(new Promise<void>(resolve => { done = resolve; }));
    button("tax").click();
    expect(onCivicDecree).toHaveBeenLastCalledWith(1, 25, "主城");
    button("levy").click();
    expect(onCivicDecree).toHaveBeenCalledTimes(1);
    panel.setCivicView({ name: "主城", tax_rate: 25, work_rate: 100 });
    done();
    await Promise.resolve();
    expect(button("tax").disabled).toBe(true);
    button("work").click();
    expect(onCivicDecree).toHaveBeenLastCalledWith(2, 70, "主城");
    for (const [action, decree] of [["pacify", 3], ["levy", 4]] as const) {
      await Promise.resolve();
      button(action).click();
      expect(onCivicDecree).toHaveBeenLastCalledWith(decree, 0, "主城");
    }
    await Promise.resolve();
    edit("name", "新野");
    button("rename").click();
    expect(onCivicDecree).toHaveBeenLastCalledWith(5, 0, "新野");
  });
});
