import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayPort } from "@/net/GatewayClient";
import type { MainCitySession } from "@/net/bootstrapSession";
import { WorldPanels } from "./WorldPanels";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
function setup() {
  const mount = document.createElement("div"), form = document.createElement("div"), status = vi.fn();
  form.innerHTML = '<input data-field="to-x"><input data-field="to-y">';
  const session = { serverId: 1, cityId: 1, cityName: "城", wallet: { food: 1_000 }, buildings: [], cityTroops: [], bag: [] } as MainCitySession;
  const gateway = {
    getBoundServerId: () => 1,
    getSessionGeneration: () => 1,
    listPlayerCities: vi.fn().mockResolvedValue({ cities: [] }),
    listOwnedFields: vi.fn().mockResolvedValue({
      field_limit: 3, gather_food_cost: 500, gather_duration_sec: 3_600,
      fields: [{
        x: 30, y: 40, name: "森林 Lv3", bonus_percent: 10,
        production_bonuses: [{ resource: "wood", percent: 10 }],
      }],
    }),
    listPlayerHeroes: vi.fn().mockResolvedValue({ heroes: [
      { hero_id: 4, template_name: "将领一", status: 1 },
      { hero_id: 5, template_name: "将领二", status: 3 },
      { hero_id: 6, template_name: "将领三", status: 1 },
    ] }),
    abandonField: vi.fn().mockResolvedValue({ abandoned: true }),
    startFieldGather: vi.fn().mockResolvedValue({ gather: { gather_id: 9 }, food_cost: 500 }),
    listFieldGathers: vi.fn().mockResolvedValue({ gathers: [] }),
    claimFieldGather: vi.fn().mockResolvedValue({ reward: {
      food: 320, gold: 12, items: [{ item_cfg_id: 2101, count: 1 }],
    } }),
  };
  const panels = new WorldPanels(mount, gateway as unknown as GatewayPort, () => session, { marchFormRoot: form }, status);
  panels.attach();
  const summary = () => mount.querySelector('[data-role="owned-fields-summary"]')!.textContent;
  const rows = () => [...mount.querySelectorAll<HTMLLIElement>(".world-owned-field-row")].map((row) => row.textContent);
  return { panels, mount, gateway, status, summary, rows };
}
describe("owned wild fields", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("lists resource bonuses and capacity in the focused field view", async () => {
    const { panels, mount, gateway, summary, rows } = setup();
    panels.openOwnedField(30, 40, false);
    await flush();
    expect(gateway.listOwnedFields).toHaveBeenCalledWith(1);
    expect(summary()).toContain("附属野地 1 块 / 上限 3 块");
    const capacity = mount.querySelector<HTMLProgressElement>('[data-role="field-capacity"]')!;
    expect([capacity.value, capacity.max]).toEqual([1, 3]);
    expect(rows()[0]).toContain("森林 · 3 级");
    expect(rows()[0]).toContain("(30, 40)");
    expect(rows()[0]).toContain("木材产量 +10%");
    panels.detach();
  });

  it("abandons a field through the gateway and refreshes the list", async () => {
    const { panels, mount, gateway, summary } = setup();
    panels.openOwnedField(30, 40, false);
    await flush();
    gateway.listOwnedFields.mockResolvedValueOnce({ fields: [] });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mount.querySelector<HTMLButtonElement>('[data-action="abandon-field"]')!.click();
    await flush(); await flush();
    expect(gateway.abandonField).toHaveBeenCalledWith(1, 30, 40);
    expect(summary()).toContain("尚未占领野地");
    expect(mount.querySelectorAll(".world-owned-field-row").length).toBe(0);
    panels.detach();
  });

  it("starts a gather with the selected idle hero", async () => {
    const { panels, mount, gateway } = setup();
    panels.openOwnedField(30, 40, true);
    await flush();
    const select = mount.querySelector<HTMLSelectElement>('[data-field="gather-hero"]')!;
    expect(select.querySelector<HTMLOptionElement>('option[value="5"]')!.disabled).toBe(true);
    expect(mount.querySelector(".field-gather-plan")!.textContent).toContain("500");
    select.value = "6";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    mount.querySelector<HTMLButtonElement>('[data-action="start-gather"]')!.click();
    await flush(); await flush();
    expect(gateway.startFieldGather).toHaveBeenCalledWith(1, 30, 40, 6);
    panels.detach();
  });

  it("keeps an unfinished gather visible after the field is gone and updates its readiness", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.now();
    const { panels, mount, gateway } = setup();
    gateway.listOwnedFields.mockResolvedValue({ fields: [] });
    gateway.listFieldGathers.mockResolvedValue({
      gathers: [{
        gather_id: 9, x: 30, y: 40, name: "森林 Lv3", status: 1, hero_name: "将领三",
        start_at_ms: now - 60_000, finish_at_ms: now + 60_000,
      }],
    });
    panels.openOwnedField(30, 40, true);
    await flush();
    const jobs = mount.querySelector<HTMLElement>('[data-role="field-orphan-jobs"]')!;
    const progress = jobs.querySelector("progress")!;
    const claim = jobs.querySelector<HTMLButtonElement>('[data-action="claim-gather"]')!;
    expect(jobs.hidden).toBe(false);
    expect(jobs.textContent).toContain("将领三");
    expect(jobs.textContent).toContain("采集中");
    expect(progress.value).toBe(50);
    expect(claim.disabled).toBe(true);
    claim.click();
    expect(gateway.claimFieldGather).not.toHaveBeenCalled();
    vi.setSystemTime(now + 60_000);
    panels.tickGatherCountdowns();
    expect(progress.value).toBe(100);
    expect(claim.disabled).toBe(false);
    gateway.listFieldGathers.mockResolvedValue({ gathers: [] });
    claim.click();
    await flush(); await flush();
    expect(gateway.claimFieldGather).toHaveBeenCalledWith(9);
    const receipt = mount.querySelector('[data-role="field-receipt"]')!;
    expect(receipt.textContent).toContain("粮食 +320");
    expect(receipt.textContent).toContain("南海珍珠");
    panels.detach();
  });

  it("keeps the list empty when a field read fails", async () => {
    const { panels, gateway, summary, status } = setup();
    gateway.listOwnedFields.mockRejectedValueOnce(new Error("boom"));
    panels.toggle(); await flush();
    expect(summary()).toContain("野地列表加载失败");
    expect(status).not.toHaveBeenCalledWith(expect.stringContaining("boom"));
    panels.detach();
  });
});
