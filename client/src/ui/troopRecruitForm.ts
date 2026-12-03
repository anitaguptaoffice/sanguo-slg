import type { CityTroopStack, ResourceWallet } from "@/net/bootstrapSession";
import type { CurrentRecruitRule } from "@/net/currentRecruitQueue";
import { unitLabel } from "@/net/militaryFormat";
import { previewRecruitCost, type RecruitCostPreview } from "@/net/previewRecruitCost";
import { formatUpgradeDurationSec } from "@/net/previewUpgradeCost";
import { TROOP_RECRUIT_SPECS } from "@/net/troopRecruitCatalog";

const RECRUIT_RESOURCES = [["food", "粮食"], ["wood", "木材"], ["stone", "石料"], ["iron", "铁矿"]] as const;
const integer = new Intl.NumberFormat("zh-CN");
const MAX_BATCH = 2147483647;
const LEGACY_RECRUIT_RULES: CurrentRecruitRule[] = Object.values(TROOP_RECRUIT_SPECS)
  .map(spec => ({ ...spec, maxCount: MAX_BATCH }));

export function mountRecruitUnitCards(panel: ParentNode): void {
  const roster = panel.querySelector('[data-role="recruit-unit-cards"]');
  const select = panel.querySelector<HTMLSelectElement>('[data-field="unit"]');
  if (!roster || !select) return;
  for (const { value, label } of select.options) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = "choose-recruit-unit";
    button.dataset.unit = value;
    button.setAttribute("aria-pressed", "false");
    button.innerHTML = '<img width="36" height="36" alt="" hidden><span><strong></strong><small></small></span>';
    button.querySelector("strong")!.textContent = label;
    roster.append(button);
  }
}

function setText(element: Element | null, text: string): void {
  if (element && element.textContent !== text) element.textContent = text;
}

export function recruitOrderQuote(
  panel: ParentNode,
  wallet: ResourceWallet | undefined,
  rules: CurrentRecruitRule[] | undefined,
  prepared: boolean,
) {
  const { unitCfgId, count } = readTroopRecruitForm(panel);
  const rule = (prepared ? rules : LEGACY_RECRUIT_RULES)?.find(entry => entry.unitCfgId === unitCfgId);
  const validCount = Number.isSafeInteger(count) && count >= 1 && count <= MAX_BATCH;
  const maximum = rule && wallet ? RECRUIT_RESOURCES.reduce((max, [key]) => {
    const cost = rule.recruitCostPerUnit[key];
    return cost ? Math.min(max, Math.floor(Math.max(0, wallet[key] ?? 0) / cost)) : max;
  }, rule.maxCount) : null;
  const preview = rule && validCount ? previewRecruitCost(unitCfgId, count, wallet, rule) : null;
  return { unitCfgId, count, rule, maximum, preview, canSubmit: !!preview && maximum !== null && count <= maximum };
}

export function syncRecruitOrderPanel(panel: ParentNode, {
  wallet, rules, prepared, troops, unitArt, submitting,
}: {
  wallet?: ResourceWallet;
  rules?: CurrentRecruitRule[];
  prepared: boolean;
  troops?: CityTroopStack[];
  unitArt: (unitId: number) => string | undefined;
  submitting: boolean;
}): boolean {
  const quote = recruitOrderQuote(panel, wallet, rules, prepared);
  const available = prepared ? rules : LEGACY_RECRUIT_RULES;
  for (const button of panel.querySelectorAll<HTMLButtonElement>('[data-action="choose-recruit-unit"]')) {
    const id = Number(button.dataset.unit);
    const rule = available?.find(entry => entry.unitCfgId === id);
    const count = troops?.find(troop => troop.unit_cfg_id === id)?.count ?? 0;
    button.setAttribute("aria-pressed", String(quote.unitCfgId === id));
    button.dataset.availability = rule && rule.maxCount > 0 ? "open" : "unavailable";
    button.disabled = submitting;
    const status = !available ? "待同步" : !rule ? "暂不可招" : rule.maxCount <= 0 ? "兵力已满"
      : troops ? `城内 ${integer.format(count)}` : "兵力待同步";
    setText(button.querySelector("small"), status);
    const img = button.querySelector("img")!;
    if (img.hidden) {
      const src = unitArt(id);
      if (src) {
        img.src = src;
        img.hidden = false;
      }
    }
  }
  setText(panel.querySelector('[data-role="recruit-order-unit"]'), unitLabel(quote.unitCfgId));
  setText(panel.querySelector('[data-role="recruit-order-maximum"]'), quote.maximum === null
    ? "可招数量待同步" : `本次最多 ${integer.format(quote.maximum)} 人`);
  setText(panel.querySelector('[data-role="recruit-order-duration"]'), quote.preview
    ? formatUpgradeDurationSec(quote.preview.timeSec) : "—");
  const fillMax = panel.querySelector<HTMLButtonElement>('[data-action="recruit-max"]');
  if (fillMax) {
    fillMax.disabled = submitting || !quote.maximum;
    fillMax.dataset.count = String(quote.maximum ?? 0);
  }
  for (const [key, label] of RECRUIT_RESOURCES) {
    const cell = panel.querySelector(`[data-recruit-resource="${key}"]`);
    const total = quote.preview?.cost[key];
    const short = wallet && total !== undefined ? Math.max(0, total - (wallet[key] ?? 0)) : 0;
    if (cell instanceof HTMLElement) cell.dataset.short = String(short > 0);
    setText(cell?.querySelector("strong") ?? null, total === undefined ? "—" : integer.format(total));
    setText(cell?.querySelector("small") ?? null, short ? `缺${label} ${integer.format(short)}` : "");
  }
  const hint = !available ? "募兵资料待同步" : !quote.rule ? "当前兵种暂不可招募"
    : quote.rule.maxCount === 0 || quote.count > quote.rule.maxCount ? "本次人数超过该兵种剩余容量"
    : !quote.preview ? "请输入有效的募兵人数" : "";
  const limit = panel.querySelector<HTMLElement>('[data-role="recruit-order-limit"]');
  if (limit) {
    setText(limit, hint);
    limit.hidden = !hint;
  }
  return quote.canSubmit;
}

export function readTroopRecruitForm(panel: ParentNode): { unitCfgId: number; count: number } {
  const unitEl = panel.querySelector('[data-field="unit"]') as HTMLSelectElement | null;
  const countEl = panel.querySelector('[data-field="recruit-count"]') as HTMLInputElement | null;
  const unitCfgId = Number(unitEl?.value ?? 1);
  const count = Number(countEl?.value ?? 1);
  return { unitCfgId, count };
}

export function setTroopRecruitFormError(panel: ParentNode | null | undefined, message: string | null): void {
  const el = panel?.querySelector('[data-role="troop-recruit-form-error"]');
  if (!el) return;
  if (message?.trim()) {
    el.textContent = message;
    el.classList.remove("hidden");
  } else {
    el.textContent = "";
    el.classList.add("hidden");
  }
}

/** 军事/队列募兵区：只读预览 + 募兵按钮 disabled（不发 RPC）。 */
export function syncTroopRecruitFormPreview(
  panel: ParentNode,
  wallet: ResourceWallet | undefined,
): RecruitCostPreview | null {
  const previewEl = panel.querySelector('[data-role="troop-recruit-preview"]');
  const btn = panel.querySelector<HTMLButtonElement>('[data-action="recruit"]');
  const { unitCfgId, count } = readTroopRecruitForm(panel);
  const preview = previewRecruitCost(unitCfgId, count, wallet);

  if (previewEl) {
    previewEl.textContent = preview?.summaryLine ?? "暂无募兵配置";
  }
  if (btn) {
    btn.disabled = !preview?.canAfford;
  }
  setTroopRecruitFormError(panel, preview?.insufficientHint ?? null);
  return preview;
}
