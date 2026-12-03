import type { ResourceWallet } from "@/net/bootstrapSession";
import { formatResourceAmount } from "@/net/hudFormat";
import {
  MARCH_FORM_INFANTRY_UNIT_CFG_ID,
  WORLD_MAP_COORD_MAX,
  availableMarchTroops,
  setMarchFormErrorDisplay,
  readMarchUnitCfgId,
  readMarchExtraTroops,
  parseMarchTroopCount,
  type MarchTroopDraft,
  validateMarchForm,
  type MarchFormValidationResult,
} from "@/net/marchFormValidation";
import { readMarchHeroIdRaw, type MarchHeroRow } from "@/net/marchHeroPick";
import type { CityTroopStack } from "@/net/militaryFormat";
import { formatMarchRemainingMs, formatTroopStacks, unitLabel } from "@/net/militaryFormat";
import { formatHeroBonus } from "@/net/heroMailState";
import { formatUpgradeDurationSec } from "@/net/previewUpgradeCost";

/** 与 spec/data/source/params/march.yml `sec_per_cell_at_speed_50` 及 internal/military/march/duration.go 一致。 */
export const MARCH_SEC_PER_CELL_AT_SPEED_50 = 72;

/** 与 spec/rules/params.yml combat.troops 及 cfg_unit.stats 对齐（出征预览用）。 */
const UNIT_MARCH_STATS: Record<number, { speed: number; foodUpkeep: number }> = {
  1: { speed: 50, foodUpkeep: 1 },
  2: { speed: 100, foodUpkeep: 2 },
  3: { speed: 60, foodUpkeep: 1 },
  4: { speed: 30, foodUpkeep: 3 },
};

export const MARCH_FORM_SUMMARY_CLASS = "march-form-summary";
export const MARCH_FORM_SUMMARY_RESOURCE_WARN_CLASS = "resource-warn";

export type MarchFormSnapshot = {
  toXRaw: string;
  toYRaw: string;
  marchCountRaw: string;
  heroIdRaw: string;
  unitCfgId: number;
  extraTroops?: MarchTroopDraft[];
  cityX?: number;
  cityY?: number;
  wallet?: ResourceWallet;
};

export type MarchFormSummaryResult = {
  summaryLine: string;
  resourceWarn: boolean;
  resourceWarnLine: string | null;
  /** 途粮估算（与 `resourceWarnLine` 同源；供 CLIENT-253 底栏残余对照）。 */
  estimatedFoodCost: number;
};

export type MarchPlanning = {
  numerator: number;
  speeds: ReadonlyMap<number, number>;
  baseCommandCapacity?: number;
  troopsPerCommand?: number;
  heroForceCost?: number;
};
export type MarchDestination = { x: number; y: number; name: string; detail: string };
export type MarchCommander = {
  heroId: number;
  name?: string;
  command?: number;
  force?: number;
  forceMax?: number;
  attackBps?: number;
  defenseBps?: number;
};

export function parseMarchPlanning(value: unknown): MarchPlanning | undefined {
  if (value == null || typeof value !== "object") return undefined;
  const { travel_seconds_numerator: numerator, units, base_command_capacity, troops_per_command, hero_force_cost } = value as {
    travel_seconds_numerator: number; units: unknown; base_command_capacity: number; troops_per_command: number; hero_force_cost: number;
  };
  if (!Number.isSafeInteger(numerator) || numerator <= 0 || !Array.isArray(units)) return undefined;
  const speeds = new Map<number, number>();
  for (const row of units) {
    const { unit_cfg_id: id, speed } = row ?? {};
    if (!Number.isInteger(id) || id <= 0 || speeds.has(id) || !Number.isInteger(speed) || speed <= 0) return undefined;
    speeds.set(id, speed);
  }
  if (!speeds.size) return undefined;
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0 ? n : undefined;
  return {
    numerator, speeds, baseCommandCapacity: positive(base_command_capacity),
    troopsPerCommand: positive(troops_per_command), heroForceCost: positive(hero_force_cost),
  };
}

export function marchCommandCapacity(planning: MarchPlanning | undefined, commander: MarchCommander | null): number | undefined {
  if (!planning?.baseCommandCapacity || !planning.troopsPerCommand || commander?.command == null) return undefined;
  return planning.baseCommandCapacity + Math.max(0, commander.command) * planning.troopsPerCommand;
}

function marchDrafts(snapshot: MarchFormSnapshot): MarchTroopDraft[] {
  return [{ unitCfgId: snapshot.unitCfgId, countRaw: snapshot.marchCountRaw }, ...(snapshot.extraTroops ?? [])];
}

export function marchRoutePreview(snapshot: MarchFormSnapshot, planning?: MarchPlanning) {
  const x = parseCoordForSummary(snapshot.toXRaw), y = parseCoordForSummary(snapshot.toYRaw);
  if (x == null || y == null || x < 0 || y < 0 || x > WORLD_MAP_COORD_MAX || y > WORLD_MAP_COORD_MAX) return null;
  const { cityX, cityY } = snapshot;
  const distance = cityX != null && cityY != null && Number.isInteger(cityX) && Number.isInteger(cityY)
    ? chebyshevGridDistance(cityX, cityY, x, y) : null;
  const selected = marchDrafts(snapshot).filter(unit => parseMarchTroopCount(unit.countRaw) !== null);
  const units = selected.length ? selected.map(unit => unit.unitCfgId) : [snapshot.unitCfgId];
  const speeds = units.map(id => planning?.speeds.get(id));
  const speed = speeds.every((value): value is number => value !== undefined) ? Math.min(...speeds) : null;
  const travelSeconds = distance && speed && planning ? Math.ceil(distance * planning.numerator / speed) : null;
  const slowest = speed === null ? [] : units.filter((_, index) => speeds[index] === speed);
  return { x, y, distance, travelSeconds, speed, slowest };
}

type MarchOrderPreviewContext = {
  planning?: MarchPlanning;
  destination: MarchDestination | null;
  origin?: string;
  cityTroops: CityTroopStack[];
  ready: boolean;
  commander: MarchCommander | null;
  comparedCommander?: MarchCommander | null;
  validation: MarchFormValidationResult;
  nowMs: number;
  unitArt?: (unitCfgId: number) => string | undefined;
  submitting: boolean;
};

function setMarchFact(root: ParentNode, role: string, text: string): void {
  const node = root.querySelector(`[data-role="${role}"]`);
  if (node && node.textContent !== text) node.textContent = text;
}

const formatMarchNumber = (value: number) => value.toLocaleString("zh-CN");

function syncCommanderComparison(root: ParentNode, context: MarchOrderPreviewContext): void {
  const current = context.commander;
  const previous = context.comparedCommander;
  const effects = root.querySelector<HTMLElement>('[data-role="march-commander-effects"]');
  if (effects) effects.hidden = !current;
  if (current) {
    setMarchFact(root, "march-attack-bonus", current.attackBps == null ? "—" : formatHeroBonus(current.attackBps));
    setMarchFact(root, "march-defense-bonus", current.defenseBps == null ? "—" : formatHeroBonus(current.defenseBps));
  }
  const cost = context.planning?.heroForceCost;
  const force = current?.force;
  setMarchFact(root, "march-force-cost", cost === undefined ? "—" : force === undefined ? String(cost) : `本次 ${cost} · 当前 ${force}`);
  const stamina = root.querySelector<HTMLProgressElement>('[data-role="march-stamina-meter"]');
  if (stamina) {
    stamina.hidden = force === undefined || !current?.forceMax;
    stamina.max = current?.forceMax || 1;
    stamina.value = force ?? 0;
    stamina.dataset.short = String(cost !== undefined && force !== undefined && force < cost);
  }

  const deltas: string[] = [];
  if (previous && current && previous.heroId !== current.heroId) {
    const cap = marchCommandCapacity(context.planning, current);
    const oldCap = marchCommandCapacity(context.planning, previous);
    if (cap !== undefined && oldCap !== undefined) {
      const difference = (cap - oldCap).toLocaleString("zh-CN", { signDisplay: "exceptZero" });
      deltas.push(`领兵 ${difference}`);
    }
    for (const [label, before, after] of [
      ["攻击", previous.attackBps, current.attackBps], ["防御", previous.defenseBps, current.defenseBps],
    ] as const) {
      if (before == null || after == null) continue;
      const points = ((after - before) / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
      deltas.push(`${label} ${points} 个百分点`);
    }
  }
  setMarchFact(root, "march-commander-compare", deltas.length ? `较${previous?.name ?? "上一位将领"} · ${deltas.join(" · ")}` : "");
}

function syncMarchTroopRows(root: ParentNode, drafts: MarchTroopDraft[], counts: number[], total: number,
  cap: number | undefined, context: MarchOrderPreviewContext): void {
  const rows = [root.querySelector('[data-march-primary]') ?? root, ...root.querySelectorAll('[data-march-extra]')];
  const selected = new Set(drafts.map(unit => unit.unitCfgId));
  for (const [index, row] of rows.entries()) {
    const draft = drafts[index];
    if (!draft) continue;
    const { unitCfgId } = draft;
    const count = counts[index];
    const available = availableMarchTroops(context.cityTroops, unitCfgId);
    const remaining = cap === undefined ? available : Math.max(0, cap - (total - count));
    const maximum = Math.min(available, remaining);
    setMarchFact(row, "march-available", context.ready ? `城内可用 ${formatMarchNumber(available)}` : "兵力待同步");
    const select = row.querySelector<HTMLSelectElement>('[data-field="march-unit"], [data-field="march-extra-unit"]');
    for (const option of select?.options ?? []) {
      const id = Number(option.value);
      const label = context.ready ? `${unitLabel(id)} · ${formatMarchNumber(availableMarchTroops(context.cityTroops, id))}` : unitLabel(id);
      if (option.textContent !== label) option.textContent = label;
      option.disabled = id !== unitCfgId && selected.has(id);
    }
    const meter = row.querySelector<HTMLProgressElement>('[data-role="march-troop-meter"]');
    if (meter) {
      meter.hidden = !context.ready || maximum <= 0;
      meter.value = maximum > 0 ? Math.min(1, count / maximum) : 0;
      meter.dataset.short = String(count > maximum);
    }
    const max = row.querySelector<HTMLButtonElement>('[data-action="march-max"]');
    if (max) {
      max.disabled = !context.ready || maximum <= 0 || context.submitting;
      max.dataset.count = String(maximum);
    }
    const remove = row.querySelector<HTMLButtonElement>('[data-action="march-remove-unit"]');
    if (remove) remove.hidden = drafts.length < 2;
    const art = row.querySelector<HTMLImageElement>('[data-role="march-unit-art"]');
    const src = context.unitArt?.(unitCfgId);
    if (art) {
      if (src && art.getAttribute("src") !== src) art.src = src;
      art.hidden = !src;
    }
    const recruit = row.querySelector<HTMLButtonElement>('[data-action="recruit-for-march"]');
    if (recruit) {
      recruit.hidden = !context.ready || available > 0;
      recruit.dataset.unitCfgId = String(unitCfgId);
    }
  }
  const add = root.querySelector<HTMLButtonElement>('[data-action="march-add-unit"]');
  if (add) {
    const canAdd = context.cityTroops.some(unit => (unit.count ?? 0) > 0 && unit.unit_cfg_id && !selected.has(unit.unit_cfg_id));
    add.disabled = !context.ready || !canAdd || context.submitting;
  }
}

export function syncMarchOrderPreview(formRoot: ParentNode, snapshot: MarchFormSnapshot, context: MarchOrderPreviewContext): void {
  const root = formRoot.querySelector('[data-role="march-order"]');
  if (!root) return;
  const set = (role: string, text: string) => setMarchFact(root, role, text);
  const route = marchRoutePreview(snapshot, context.planning);
  const mapTarget = route && context.destination?.x === route.x && context.destination.y === route.y ? context.destination : null;
  const coord = route ? `(${route.x}, ${route.y})` : "";
  set("march-destination-name", mapTarget?.name ?? (coord || "请选择目的地"));
  set("march-destination-detail", mapTarget ? `${coord} · ${mapTarget.detail}` : route ? "坐标选点" : "可从大地图选点或输入坐标");
  set("march-origin", context.origin || "当前城池");
  set("march-distance", route?.distance == null ? "—" : `${route.distance} 格`);
  set("march-travel-time", route?.travelSeconds ? formatUpgradeDurationSec(route.travelSeconds) : "—");
  const arrival = route?.travelSeconds ? new Date(context.nowMs + route.travelSeconds * 1000) : null;
  const today = new Date(context.nowMs);
  set("march-arrival-time", arrival ? arrival.toLocaleString("zh-CN", {
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    ...(arrival.toDateString() !== today.toDateString() ? { month: "numeric", day: "numeric" } : {}),
  }) : "—");

  const cap = marchCommandCapacity(context.planning, context.commander);
  const drafts = marchDrafts(snapshot);
  const counts = drafts.map(unit => parseMarchTroopCount(unit.countRaw) ?? 0);
  const total = counts.reduce((sum, count) => sum + count, 0);
  set("march-capacity", cap === undefined ? "" : `领兵上限 ${formatMarchNumber(cap)}`);
  set("march-command-count", `已选 ${formatMarchNumber(total)}`);
  const meter = root.querySelector<HTMLProgressElement>('[data-role="march-command-meter"]');
  if (meter) {
    meter.hidden = cap === undefined;
    meter.max = cap ?? 1;
    meter.value = Math.min(total, meter.max);
    meter.dataset.short = String(cap !== undefined && total > cap);
  }
  set("march-troops-committed", total ? formatTroopStacks(drafts.flatMap((unit, index) =>
    counts[index] > 0 ? [{ unit_cfg_id: unit.unitCfgId, count: counts[index] }] : [])) : "—");
  set("march-speed", route?.speed ? `${route.speed} · ${route.slowest.map(unitLabel).join("、")}` : "—");
  syncCommanderComparison(root, context);
  syncMarchTroopRows(root, drafts, counts, total, cap, context);

  const status = cap !== undefined && total > cap
    ? `这位将领最多可带 ${formatMarchNumber(cap)} 人，当前超出 ${formatMarchNumber(total - cap)} 人。`
    : !route ? (!snapshot.toXRaw && !snapshot.toYRaw ? "" : "请输入有效的地图坐标。")
    : !context.ready ? "正在同步城内兵力。"
    : !context.validation.ok ? context.validation.message : "";
  set("march-order-validation", status);
}

export function chebyshevGridDistance(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): number {
  const dx = Math.abs(fromX - toX);
  const dy = Math.abs(fromY - toY);
  return Math.max(dx, dy);
}

export function marchDurationSecFromDistance(distance: number, speed: number): number {
  if (distance <= 0) return 0;
  const s = speed > 0 ? speed : 1;
  const sec = (distance * MARCH_SEC_PER_CELL_AT_SPEED_50 * 50) / s;
  if (sec < 1) return 1;
  return Math.ceil(sec);
}

export function unitMarchSpeed(unitCfgId: number): number {
  return UNIT_MARCH_STATS[unitCfgId]?.speed ?? 50;
}

export function unitFoodUpkeep(unitCfgId: number): number {
  return UNIT_MARCH_STATS[unitCfgId]?.foodUpkeep ?? 1;
}

/** 行军途中粮消耗估算：food_upkeep × 兵力 × 单程耗时（小时，向上取整）。 */
export function estimateMarchFoodCost(
  unitCfgId: number,
  troopCount: number,
  durationSec: number,
): number {
  if (troopCount <= 0 || durationSec <= 0) return 0;
  const upkeep = unitFoodUpkeep(unitCfgId);
  const hours = Math.ceil(durationSec / 3600);
  return upkeep * troopCount * Math.max(1, hours);
}

function parseCoordForSummary(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  return n;
}

function parseMarchCountForSummary(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return null;
  return n;
}

function formatTargetCoordDisplay(toXRaw: string, toYRaw: string, toX: number | null, toY: number | null): string {
  if (toX != null && toY != null) return `(${toX},${toY})`;
  const x = toXRaw.trim() || "?";
  const y = toYRaw.trim() || "?";
  return `(${x},${y})`;
}

function formatMarchResourceWarnLine(
  wallet: ResourceWallet | undefined,
  foodNeed: number,
): string | null {
  if (foodNeed <= 0) return null;
  const have = wallet?.food ?? 0;
  if (have >= foodNeed) return null;
  return `粮持有量低于途粮估算（约 ${formatResourceAmount(foodNeed)}，持 ${formatResourceAmount(have)}）`;
}

/**
 * 出征表单只读汇总（CLIENT-089）：目标格点、兵力合计、CLIENT-047 同源 ETA（表单快照推算 arrive_at，不发 StartMarch）。
 */
export function formatMarchFormSummary(
  snapshot: MarchFormSnapshot,
  nowMs: number,
): MarchFormSummaryResult {
  const unitCfgId = snapshot.unitCfgId > 0 ? snapshot.unitCfgId : MARCH_FORM_INFANTRY_UNIT_CFG_ID;
  const unitName = unitLabel(unitCfgId);
  const toX = parseCoordForSummary(snapshot.toXRaw);
  const toY = parseCoordForSummary(snapshot.toYRaw);
  const marchCount = parseMarchCountForSummary(snapshot.marchCountRaw);
  const target = formatTargetCoordDisplay(snapshot.toXRaw, snapshot.toYRaw, toX, toY);
  const troopPart = marchCount != null ? `${unitName}×${marchCount}` : `${unitName}×—`;

  let etaPart = "ETA —";
  let foodNeed = 0;

  const cityX = snapshot.cityX;
  const cityY = snapshot.cityY;
  if (
    toX != null &&
    toY != null &&
    cityX != null &&
    cityY != null &&
    Number.isInteger(cityX) &&
    Number.isInteger(cityY)
  ) {
    const distance = chebyshevGridDistance(cityX, cityY, toX, toY);
    const speed = unitMarchSpeed(unitCfgId);
    const durationSec = marchDurationSecFromDistance(distance, speed);
    const arriveAtMs = nowMs + durationSec * 1000;
    etaPart = formatMarchRemainingMs(nowMs, arriveAtMs);
    if (marchCount != null) {
      foodNeed = estimateMarchFoodCost(unitCfgId, marchCount, durationSec);
    }
  }

  const resourceWarnLine = formatMarchResourceWarnLine(snapshot.wallet, foodNeed);
  const foodHint =
    foodNeed > 0 ? ` · 途粮约 ${formatResourceAmount(foodNeed)}（仅估算，当前出征不扣粮）` : "";
  const summaryLine = `出征汇总：目标 ${target} · ${troopPart} · ${etaPart}${foodHint}`;

  return {
    summaryLine,
    resourceWarn: resourceWarnLine != null,
    resourceWarnLine,
    estimatedFoodCost: foodNeed,
  };
}

export function readMarchFormSnapshot(
  formRoot: ParentNode | null | undefined,
  opts?: { cityX?: number; cityY?: number; wallet?: ResourceWallet },
): MarchFormSnapshot {
  const toXRaw =
    (formRoot?.querySelector('[data-field="to-x"]') as HTMLInputElement | null)?.value ?? "";
  const toYRaw =
    (formRoot?.querySelector('[data-field="to-y"]') as HTMLInputElement | null)?.value ?? "";
  const marchCountRaw =
    (formRoot?.querySelector('[data-field="march-count"]') as HTMLInputElement | null)?.value ??
    "";
  const heroIdRaw = readMarchHeroIdRaw(formRoot);
  return {
    toXRaw,
    toYRaw,
    marchCountRaw,
    heroIdRaw,
    unitCfgId: readMarchUnitCfgId(formRoot),
    extraTroops: readMarchExtraTroops(formRoot),
    cityX: opts?.cityX,
    cityY: opts?.cityY,
    wallet: opts?.wallet,
  };
}

/** 军事面板 `data-role="march-form-summary"` / `march-form-summary-warn` 渲染。 */
export function setMarchFormSummaryDisplay(
  formRoot: ParentNode | null | undefined,
  result: MarchFormSummaryResult,
): void {
  const summaryEl = formRoot?.querySelector('[data-role="march-form-summary"]');
  const warnEl = formRoot?.querySelector('[data-role="march-form-summary-warn"]');
  if (summaryEl) {
    summaryEl.textContent = result.summaryLine;
    summaryEl.classList.toggle(MARCH_FORM_SUMMARY_RESOURCE_WARN_CLASS, result.resourceWarn);
  }
  if (warnEl) {
    if (result.resourceWarnLine) {
      warnEl.textContent = result.resourceWarnLine;
      warnEl.classList.remove("hidden");
    } else {
      warnEl.textContent = "";
      warnEl.classList.add("hidden");
    }
  }
}

export type MarchFormInlineFeedbackContext = {
  cityX?: number;
  cityY?: number;
  cityTroops: CityTroopStack[];
  ownedHeroes?: MarchHeroRow[];
  localBusyHeroIds?: ReadonlySet<number>;
  wallet?: ResourceWallet;
  clockMs: number;
};

/** CLIENT-048 + CLIENT-089：预填或输入变更时同步 summary 与内联校验。 */
export function syncMarchFormInlineFeedback(
  formRoot: ParentNode | null | undefined,
  ctx: MarchFormInlineFeedbackContext,
): void {
  if (formRoot?.querySelector('[data-role="march-order"]')) return;
  const snap = readMarchFormSnapshot(formRoot, {
    cityX: ctx.cityX,
    cityY: ctx.cityY,
    wallet: ctx.wallet,
  });
  setMarchFormSummaryDisplay(formRoot, formatMarchFormSummary(snap, ctx.clockMs));
  const validated = validateMarchForm({
    toXRaw: snap.toXRaw,
    toYRaw: snap.toYRaw,
    marchCountRaw: snap.marchCountRaw,
    unitCfgId: snap.unitCfgId,
    heroIdRaw: snap.heroIdRaw,
    ownedHeroes: ctx.ownedHeroes,
    localBusyHeroIds: ctx.localBusyHeroIds,
    cityX: ctx.cityX,
    cityY: ctx.cityY,
    cityTroops: ctx.cityTroops,
  });
  setMarchFormErrorDisplay(formRoot, validated.ok ? null : validated.message);
}
