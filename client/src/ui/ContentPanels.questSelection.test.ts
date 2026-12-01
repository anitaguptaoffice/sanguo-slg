import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ContentPanels } from "./ContentPanels";
import type { GatewayPort } from "@/net/GatewayClient";
import type { MainCitySession } from "@/net/bootstrapSession";
const cleanup: Array<() => void> = [];
const flush = () => new Promise(r => setTimeout(r, 0));
const rows = [{ quest_cfg_id: 1001, quest_code: "tutorial_build_hall", state: 4 },
  { quest_cfg_id: 1002, quest_code: "tutorial_recruit", state: 3, progress_current: 1, progress_target: 1 },
  { quest_cfg_id: 1003, quest_code: "tutorial_next", state: 1 }];
beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup.splice(0).forEach(fn => fn()); document.body.innerHTML = ""; });
async function setup(quests: unknown[] = rows) {
  const mount = document.createElement("div"); document.body.append(mount);
  const gateway = { getBoundServerId: () => 1,
    listPlayerQuests: vi.fn(async () => ({ quests })),
    acceptQuest: vi.fn(async () => ({})),
    claimQuestReward: vi.fn(() => new Promise(() => {})),
  };
  const session = { serverId: 1, cityId: 1, player: { player_id: 1 }, wallet: {}, bag: [], buildings: [] } as unknown as MainCitySession;
  const panel = new ContentPanels(mount, gateway as unknown as GatewayPort, () => session, vi.fn(), vi.fn());
  panel.attach(); panel.toggleQuest(); cleanup.push(() => panel.detach()); await flush();
  const row = (id: number) => mount.querySelector<HTMLElement>(`[data-quest-id="${id}"]`);
  const action = (id: number) => row(id)?.querySelector<HTMLButtonElement>("button");
  const refresh = mount.querySelector<HTMLButtonElement>('[data-action="refresh-quests"]')!;
  return { mount, gateway, row, action, refresh };
}

it("shows a Chinese task and its own accessible action without numeric input", async () => {
  const f = await setup();
  expect(f.mount.querySelector('[data-center-panel="quest"]')).not.toBeNull();
  expect(f.mount.querySelector('[data-field="quest-id"]')).toBeNull();
  expect(f.row(1001)?.textContent).toContain("奠基治所");
  expect(f.row(1002)?.textContent).toContain("延贤入幕");
  expect(f.row(1002)?.textContent).not.toMatch(/1002|tutorial_|#/);
  expect(f.action(1002)?.getAttribute("aria-label")).toBe("领奖 · 延贤入幕");
});

it("the clicked row dispatches only its own action and ignores repeated pending claims", async () => {
  const f = await setup();
  f.action(1003)!.click(); await flush();
  expect(f.gateway.acceptQuest).toHaveBeenCalledExactlyOnceWith(1, 1003);
  f.action(1002)!.click(); f.action(1002)!.click(); f.action(1003)!.click();
  expect(f.gateway.claimQuestReward).toHaveBeenCalledExactlyOnceWith(1, 1002);
  expect(f.gateway.acceptQuest).toHaveBeenCalledTimes(1);
});

it("completed tutorial rewards remain recoverable, with no submit for in-progress or invalid rows", async () => {
  const f = await setup([...rows, { quest_cfg_id: 1004, state: 2 }, { quest_cfg_id: -1, state: 3 }]);
  expect(f.action(1001)?.textContent).toBe("核对奖励");
  expect(f.action(1004)).toBeNull();
  expect(f.row(-1)).toBeNull();
  f.gateway.listPlayerQuests.mockResolvedValueOnce({ quests: [] });
  f.refresh.click(); await flush();
  expect(f.mount.querySelector('[data-role="quest-list"]')?.textContent).toBe("暂无成长任务");
  expect(f.mount.querySelector('[data-quest-id]')).toBeNull();
});

it("refresh restores the focused task action and leaves outside focus alone", async () => {
  const f = await setup(); f.action(1002)!.focus();
  f.refresh.click(); await flush(); expect(document.activeElement).toBe(f.action(1002));
  f.refresh.focus(); f.refresh.click(); await flush();
  expect(document.activeElement).toBe(f.refresh);
});
