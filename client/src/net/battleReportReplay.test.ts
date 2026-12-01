import { describe, expect, it } from "vitest";
import { mountBattleReportReplayStage } from "@/ui/battleReportReplayStage";
import {
  BATTLE_REPLAY_INITIAL,
  battleReplayTickIntervalMs,
  reduceBattleReplayState,
  troopBarPercent,
} from "@/net/battleReportReplay";

describe("battleReportReplay state", () => {
  it("advances on tick while playing", () => {
    let s = reduceBattleReplayState(BATTLE_REPLAY_INITIAL, { type: "play" }, 5);
    s = reduceBattleReplayState(s, { type: "tick" }, 5);
    expect(s.roundIndex).toBe(1);
  });

  it("stops at last round on tick", () => {
    let s = { ...BATTLE_REPLAY_INITIAL, roundIndex: 3, playing: true };
    s = reduceBattleReplayState(s, { type: "tick" }, 4);
    expect(s.roundIndex).toBe(3);
    expect(s.atSettlement).toBe(true);
    expect(s.playing).toBe(false);
  });

  it("jump-settlement lands on final index", () => {
    const s = reduceBattleReplayState(BATTLE_REPLAY_INITIAL, { type: "jump-settlement" }, 8);
    expect(s.roundIndex).toBe(7);
    expect(s.atSettlement).toBe(true);
  });

  it("shows the last round, steps back from settlement and replays from the beginning", () => {
    const stage = mountBattleReportReplayStage(document.createElement("div"), [
      { round: 1, attacker_units: {}, attacker_troops: { infantry: 10 } },
      { round: 2, attacker_units: {}, attacker_troops: { infantry: 6 } },
    ]);
    const click = (action: string) =>
      stage.root.querySelector<HTMLButtonElement>(`[data-action="replay-${action}"]`)!.click();
    const caption = () => stage.root.querySelector('[data-role="replay-caption"]')!.textContent;
    try {
      click("next");
      expect(caption()).toContain("第 2 回合");
      expect(stage.root.textContent).toContain("攻方兵力 60%");
      click("next");
      expect(caption()).toBe("战斗已结束");
      click("prev");
      expect(caption()).toContain("第 2 回合");
      click("settlement");
      click("toggle");
      expect(caption()).toContain("第 1 回合");
      expect(stage.getState().playing).toBe(true);
    } finally {
      stage.dispose();
    }
  });

  it("speed affects tick interval", () => {
    expect(battleReplayTickIntervalMs(1)).toBeGreaterThan(battleReplayTickIntervalMs(4));
  });

  it("troopBarPercent scales against baseline", () => {
    expect(troopBarPercent({ "1": 50, "2": 50 }, 200)).toBe(50);
  });
});
