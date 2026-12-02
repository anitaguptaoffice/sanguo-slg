import { describe, expect, it } from "vitest";
import {
  buildBattleReportReadout,
  buildBattleReportTroopScan,
  formatBattleReportSideLabel,
  pickBattleTroopSnapshot,
} from "@/net/battleReportDetailSummary";

describe("battleReportDetailSummary", () => {
  const summary = {
    report_id: 1,
    attacker_player_id: 10,
    defender_player_id: 20,
    location_x: 3,
    location_y: 4,
  };

  it("uses readable labels when the summary only has IDs", () => {
    expect(formatBattleReportSideLabel("attacker", summary)).toBe("攻方");
    expect(formatBattleReportSideLabel("defender", summary)).toBe("守方");
    expect(formatBattleReportSideLabel("defender", { defender_city_id: 5 })).toBe("城内守军");
  });

  it("prefers opening round troops over final maps", () => {
    const detail = {
      rounds: [
        {
          round: 1,
          attacker_troops: { infantry: 100 },
          defender_troops: { cavalry: 50 },
        },
      ],
      final_attacker: { infantry: 10 },
      final_defender: { cavalry: 5 },
    };
    expect(pickBattleTroopSnapshot(detail)).toEqual({
      attacker: { infantry: 100 },
      defender: { cavalry: 50 },
    });
    const scan = buildBattleReportTroopScan(summary, detail);
    expect(scan.attackerTroops).toContain("步兵 100");
    expect(scan.defenderTroops).toContain("骑兵 50");
    expect(scan.openingRoundLine).toContain("第 1 回合");
  });

  it("falls back to final troop maps when no rounds", () => {
    const detail = {
      final_attacker: { archer: 30 },
      final_defender: { siege: 2 },
    };
    const scan = buildBattleReportTroopScan(summary, detail);
    expect(scan.attackerTroops).toContain("弓兵 30");
    expect(scan.defenderTroops).toContain("器械 2");
    expect(scan.openingRoundLine).toBe("");
  });

  it("keeps viewer-relative outcomes, exact unit counts and staged rewards separate", () => {
    const detail = {
      attacker_casualties: { infantry: 12 }, attacker_casualties_units: { "1": 3, "8": 1 },
      final_attacker: { infantry: 40 }, final_attacker_units: { "1": 26, "8": 10 },
      defender_casualties: { infantry: 20 }, final_defender: {},
      loot: { food: 120, wood: 0 }, hero_exp_gained: 20, occupy_result: "occupied",
    };
    const view = buildBattleReportReadout({ ...summary, outcome: 1 }, detail,
      { march_id: 7, purpose: 4, return_state: "returning" }, 10);
    expect(view).toMatchObject({
      headline: "战斗胜利", occupation: "已占领", returnLabel: "部队返程中，战利品归队后入账",
      sides: [{ role: "我方", losses: 4, survivors: 36 }, { role: "敌方", losses: 20, survivors: 0 }],
      rewards: [{ label: "粮食", amount: 120 }, { label: "主将经验", amount: 20 }],
    });
    const defender = buildBattleReportReadout({ ...summary, outcome: 1 }, detail, undefined, 20);
    expect(defender).toMatchObject({ headline: "战斗失败", viewerSide: "defender", returnLabel: "" });
    expect(buildBattleReportReadout(summary, undefined, undefined, undefined).sides[0]).toMatchObject({
      losses: null, survivors: null,
    });
  });
});
