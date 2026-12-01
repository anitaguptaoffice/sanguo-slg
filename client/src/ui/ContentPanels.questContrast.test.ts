import { describe, expect, it } from "vitest";
import { ContentPanels } from "./ContentPanels";
import type { GatewayPort } from "@/net/GatewayClient";
import type { MainCitySession } from "@/net/bootstrapSession";
describe("quest panel uses the shared paper and ink theme", () => {
  it("marks only the real quest panel and preserves ordinary rendered quest rows", async () => {
    const mount = document.createElement("div");
    const session = { serverId: 1, cityId: 1, player: { player_id: 1 }, wallet: {}, buildings: [], bag: [] } as unknown as MainCitySession;
    const gateway = { getBoundServerId: () => 1, listPlayerQuests: async () => ({ quests: [{ quest_cfg_id: 1001, quest_code: "tutorial_build_hall", state: 2 }] }) } as unknown as GatewayPort;
    const panels = new ContentPanels(mount, gateway, () => session, () => {}, () => {});
    panels.attach();
    panels.toggleQuest();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mount.querySelectorAll(".quest-panel")).toHaveLength(1);
    expect(mount.querySelector(".quest-panel h3")?.textContent).toBe("任务");
    const list = mount.querySelector('[data-center-panel="quest"] .quest-list');
    expect(list?.textContent).toContain("奠基治所");
    expect(list?.textContent).not.toMatch(/1001|tutorial_/);
    expect(mount.querySelector('[data-center-panel="bag"]')?.classList.contains("quest-panel")).toBe(false);
    expect(mount.querySelector('[data-center-panel="shop"]')?.classList.contains("quest-panel")).toBe(false);
    panels.detach();
  });
});
