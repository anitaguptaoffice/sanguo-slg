import {
  formatCasualtyMap,
  formatBattleRoundLine,
  type BattleReportDetailView,
  type BattleReportSummary,
} from "@/net/militaryFormat";
import { itemLabel } from "@/net/contentFormat";
import { sumUnitMap } from "@/net/battleReportReplay";

export type BattleReportMarch = {
  march_id?: number;
  purpose?: number;
  return_state?: "returning" | "returned" | "no_survivors";
};

export function battleReportReturnLabel(march: BattleReportMarch | undefined, hasRewards: boolean): string {
  switch (march?.return_state) {
    case "returning": return hasRewards ? "部队返程中，战利品归队后入账" : "部队返程中";
    case "returned": return hasRewards ? "部队已归队，战利品已入账" : "部队已归队";
    case "no_survivors": return hasRewards ? "无人归队，战利品未入账" : "无人归队";
    default: return "";
  }
}

export function buildBattleReportReadout(
  summary: BattleReportSummary | undefined, detail: BattleReportDetailView | undefined,
  march: BattleReportMarch | undefined, viewerId: number | undefined,
) {
  const viewerSide = !viewerId ? null : summary?.attacker_player_id === viewerId ? "attacker"
    : summary?.defender_player_id === viewerId ? "defender" : null;
  const outcome = summary?.outcome || (detail?.result === "attacker_win" ? 1 : detail?.result === "defender_win" ? 2 : 0);
  const winningSide = outcome === 1 ? "attacker" : outcome === 2 ? "defender" : null;
  const headline = winningSide && viewerSide ? (viewerSide === winningSide ? "战斗胜利" : "战斗失败")
    : outcome === 1 ? "攻方胜利" : outcome === 2 ? "守方胜利" : outcome === 3 ? "战斗平局" : "战斗结果";
  const tone = winningSide && viewerSide ? (viewerSide === winningSide ? "win" : "loss")
    : winningSide === "attacker" ? "win" : "neutral";
  const sides = (["attacker", "defender"] as const).map(side => {
    const loss = detail?.[`${side}_casualties_units`];
    const left = detail?.[`final_${side}_units`];
    const casualties = loss && Object.keys(loss).length ? loss : detail?.[`${side}_casualties`] ?? loss;
    const survivors = left && Object.keys(left).length ? left : detail?.[`final_${side}`] ?? left;
    const known = (detail?.rounds?.length ?? 0) > 0 || Object.keys(casualties ?? {}).length > 0 ||
      Object.keys(survivors ?? {}).length > 0;
    return {
      side, name: formatBattleReportSideLabel(side, summary),
      role: viewerSide === side ? "我方" : viewerSide ? "敌方" : side === "attacker" ? "攻方" : "守方",
      hero: detail?.[`${side}_hero`]?.name?.trim() || undefined,
      losses: known && casualties ? sumUnitMap(casualties) : null,
      survivors: known && survivors ? sumUnitMap(survivors) : null,
    };
  });
  const loot = detail?.loot;
  const rewards = [
    { label: "粮食", amount: loot?.food }, { label: "木材", amount: loot?.wood },
    { label: "石料", amount: loot?.stone }, { label: "铁矿", amount: loot?.iron },
    { label: "黄金", amount: loot?.gold }, { label: "主将经验", amount: detail?.hero_exp_gained },
    ...(loot?.items ?? []).map(item => ({ label: itemLabel(item.item_cfg_id, "物资"), amount: item.count })),
  ].filter((entry): entry is { label: string; amount: number } => Number.isSafeInteger(entry.amount) && (entry.amount ?? 0) > 0);
  const occupation = detail?.occupy_result === "occupied" ? "已占领"
    : detail?.occupy_result === "cap_reached" || march?.purpose === 4 ? "未占领" : null;
  return { headline, tone, sides, rewards, occupation, viewerSide,
    returnLabel: battleReportReturnLabel(march, rewards.length > 0) };
}

export type BattleReportTroopScan = {
  attackerLabel: string;
  defenderLabel: string;
  attackerTroops: string;
  defenderTroops: string;
  openingRoundLine: string;
};

export function formatBattleReportSideLabel(
  side: "attacker" | "defender",
  summary: BattleReportSummary | undefined,
): string {
  if (side === "attacker") {
    return summary?.attacker_display_name?.trim() || "攻方";
  }
  return summary?.defender_display_name?.trim() || (summary?.defender_city_id ? "城内守军" : "守方");
}

/** 开局兵力：优先第 1 回合快照，否则 final_* 终局兵力。 */
export function pickBattleTroopSnapshot(detail: BattleReportDetailView | undefined): {
  attacker: Record<string, number> | undefined;
  defender: Record<string, number> | undefined;
} {
  const first = detail?.rounds?.[0];
  if (first?.attacker_troops || first?.defender_troops) {
    return {
      attacker: first.attacker_troops,
      defender: first.defender_troops,
    };
  }
  return {
    attacker: detail?.final_attacker,
    defender: detail?.final_defender,
  };
}

export function buildBattleReportTroopScan(
  summary: BattleReportSummary | undefined,
  detail: BattleReportDetailView | undefined,
): BattleReportTroopScan {
  const snap = pickBattleTroopSnapshot(detail);
  const opening = detail?.rounds?.[0];
  return {
    attackerLabel: formatBattleReportSideLabel("attacker", summary),
    defenderLabel: formatBattleReportSideLabel("defender", summary),
    attackerTroops: formatCasualtyMap(snap.attacker),
    defenderTroops: formatCasualtyMap(snap.defender),
    openingRoundLine: opening ? formatBattleRoundLine(opening) : "",
  };
}
