import type { QuestRow } from "@/net/contentFormat";
import { itemLabel, questDisplay, questStateLabel } from "@/net/contentFormat";

/** DATA-002 `march_ration` → item_cfg_id（catalog.json）。 */
export const MARCH_RATION_ITEM_CFG_ID = 2020;

export type DailyObjectiveKind =
  | "collect_resource"
  | "recruit_hero"
  | "train_troops"
  | "build_level"
  | "use_item"
  | "unknown";

const OBJECTIVE_LABEL: Record<DailyObjectiveKind, string> = {
  collect_resource: "采集",
  recruit_hero: "招募",
  train_troops: "练兵",
  build_level: "建造",
  use_item: "使用道具",
  unknown: "日常",
};

/** chain 400 日常 code → QUEST-003 objective type（无服务端 objective 字段时的客户端真源）。 */
const QUEST_CODE_TO_KIND: Record<string, DailyObjectiveKind> = {
  daily_food_1: "collect_resource",
  daily_wood_1: "collect_resource",
  daily_iron_1: "collect_resource",
  daily_silver_1: "collect_resource",
  daily_recruit_1: "recruit_hero",
  daily_train_1: "train_troops",
  daily_build_1: "build_level",
  daily_march_1: "use_item",
};

/** cfg_quest.quest_cfg_id 回退（与 DATA-002 generated 一致）。 */
const DAILY_CODE_BY_CFG_ID: Record<number, string> = {
  1012: "daily_food_1",
  1013: "daily_wood_1",
  1030: "daily_iron_1",
  1031: "daily_silver_1",
  1015: "daily_recruit_1",
  1014: "daily_train_1",
  1032: "daily_build_1",
  1033: "daily_march_1",
};

export function dailyQuestDisplay(q: QuestRow) {
  return questDisplay({
    ...q,
    quest_code: q.quest_code || DAILY_CODE_BY_CFG_ID[q.quest_cfg_id ?? 0],
    title: /模板\s*#\s*\d+/.test(q.title ?? "") ? undefined : q.title,
  });
}

export type DailyQuestNavAction =
  | { kind: "train_troops" }
  | { kind: "build_level" }
  | { kind: "use_item"; itemCfgId: number }
  | { kind: "recruit_hero" }
  | { kind: "collect_resource" };

export function dailyObjectiveKindForQuest(q: {
  quest_code?: string;
  quest_cfg_id?: number;
}): DailyObjectiveKind {
  const code = q.quest_code?.trim();
  if (code && QUEST_CODE_TO_KIND[code]) return QUEST_CODE_TO_KIND[code];
  return QUEST_CODE_TO_KIND[DAILY_CODE_BY_CFG_ID[q.quest_cfg_id ?? 0]] ?? "unknown";
}

export function dailyObjectiveLabel(kind: DailyObjectiveKind): string {
  return OBJECTIVE_LABEL[kind] ?? OBJECTIVE_LABEL.unknown;
}

/** chain 400 行内展示标签（可与 objective kind 不同，如 daily_march_1 → 战备）。 */
const QUEST_CODE_TO_ROW_LABEL: Record<string, string> = {
  daily_march_1: "战备",
};

export function dailyObjectiveLabelForQuest(q: {
  quest_code?: string;
  quest_cfg_id?: number;
}): string {
  const code = q.quest_code?.trim();
  if (code && QUEST_CODE_TO_ROW_LABEL[code]) return QUEST_CODE_TO_ROW_LABEL[code];
  if ((q.quest_cfg_id ?? 0) === 1033) return "战备";
  return dailyObjectiveLabel(dailyObjectiveKindForQuest(q));
}

export function formatDailyQuestLineWithObjective(q: QuestRow): string {
  const tag = dailyObjectiveLabelForQuest(q);
  const { title, progress } = dailyQuestDisplay(q);
  return `[${tag}] ${title} · ${questStateLabel(q.state)} · 进度 ${progress}`;
}

/** 可接或进行中：仍需玩家完成目标（非可领/已完成）。 */
export function dailyQuestNeedsNextStep(q: QuestRow | null | undefined): boolean {
  if (!q) return false;
  const s = q.state ?? 0;
  return s === 1 || s === 2;
}

export function resolveDailyQuestNavAction(q: QuestRow): DailyQuestNavAction | null {
  if (!dailyQuestNeedsNextStep(q)) return null;
  const kind = dailyObjectiveKindForQuest(q);
  switch (kind) {
    case "train_troops":
      return { kind: "train_troops" };
    case "build_level":
      return { kind: "build_level" };
    case "use_item":
      return { kind: "use_item", itemCfgId: MARCH_RATION_ITEM_CFG_ID };
    case "recruit_hero":
      return { kind: "recruit_hero" };
    case "collect_resource":
      return { kind: "collect_resource" };
    default:
      return null;
  }
}

export function formatDailyQuestNextStepHint(action: DailyQuestNavAction): string {
  switch (action.kind) {
    case "train_troops":
      return "前往「军事」募兵，可在「队列」查看进度。";
    case "build_level":
      return "点选主城建筑进行升级，可在「队列」查看进度。";
    case "use_item":
      return `前往「背包」使用${itemLabel(action.itemCfgId)}。`;
    case "recruit_hero":
      return "前往「将领」招募一位将领。";
    case "collect_resource":
      return "通过内政采集任务所需的资源。";
    default:
      return "";
  }
}

export function formatDailyQuestDetailWithGuidance(q: QuestRow | null): string {
  if (!q) return "";
  const { title, description, progress } = dailyQuestDisplay(q);
  const tag = dailyObjectiveLabelForQuest(q);
  return [`[${tag}] ${title}`, description, `${questStateLabel(q.state)} · 进度 ${progress}`].filter(Boolean).join("\n");
}
