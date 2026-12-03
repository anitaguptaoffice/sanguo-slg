import { setPanelFormErrorDisplay } from "@/net/contentFormValidation";
import { validateMarchHeroMarchForce } from "@/net/heroDetailForce";
import {
  type MarchHeroRow,
  validateMarchHeroSelection,
} from "@/net/marchHeroPick";
import { unitLabel } from "@/net/militaryFormat";
import type { CityTroopStack } from "@/net/militaryFormat";
import { WORLD_MAP_EDGE } from "@/ui/worldMinimap";

/** 世界格点合法上界（0..WORLD_MAP_EDGE-1）。 */
export const WORLD_MAP_COORD_MAX = WORLD_MAP_EDGE - 1;

export const MARCH_FORM_INFANTRY_UNIT_CFG_ID = 1;

/** Missing selector preserves the legacy infantry fixture; invalid selections remain invalid. */
export function readMarchUnitCfgId(formRoot: ParentNode | null | undefined): number {
  const select = formRoot?.querySelector<HTMLSelectElement>('[data-field="march-unit"]');
  return select ? Number(select.value) : MARCH_FORM_INFANTRY_UNIT_CFG_ID;
}

export type MarchTroopDraft = { unitCfgId: number; countRaw: string };
export type MarchTroop = { unit_cfg_id: number; count: number };

export function readMarchExtraTroops(formRoot: ParentNode | null | undefined): MarchTroopDraft[] {
  return Array.from(formRoot?.querySelectorAll<HTMLElement>("[data-march-extra]") ?? [], row => ({
    unitCfgId: Number(row.querySelector<HTMLSelectElement>('[data-field="march-extra-unit"]')?.value),
    countRaw: row.querySelector<HTMLInputElement>('[data-field="march-extra-count"]')?.value ?? "",
  }));
}

export function parseMarchTroopCount(raw: string): number | null {
  const count = Number(raw);
  return Number.isSafeInteger(count) && count > 0 && count <= 2147483647 ? count : null;
}

export type MarchFormValidationInput = {
  toXRaw: string;
  toYRaw: string;
  marchCountRaw: string;
  unitCfgId?: number;
  extraTroops?: MarchTroopDraft[];
  cityX?: number;
  cityY?: number;
  cityTroops: CityTroopStack[];
  heroIdRaw?: string;
  ownedHeroes?: MarchHeroRow[];
  localBusyHeroIds?: ReadonlySet<number>;
};

export type MarchFormValidationOk = {
  ok: true;
  toX: number;
  toY: number;
  marchCount: number;
  troops: MarchTroop[];
  heroId: number;
};

export type MarchFormValidationFail = {
  ok: false;
  message: string;
};

export type MarchFormValidationResult = MarchFormValidationOk | MarchFormValidationFail;

function parseWorldMapCoord(raw: string, axisLabel: "X" | "Y"): number | string {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return `目标 ${axisLabel} 不能为空`;
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n)) {
    return `目标 ${axisLabel} 须为有效数字`;
  }
  if (!Number.isInteger(n)) {
    return `目标 ${axisLabel} 须为整数`;
  }
  if (n < 0 || n > WORLD_MAP_COORD_MAX) {
    return `目标 ${axisLabel} 须在 0～${WORLD_MAP_COORD_MAX} 之间`;
  }
  return n;
}

export function availableMarchTroops(cityTroops: CityTroopStack[], unitCfgId: number): number {
  const stack = cityTroops.find((t) => t.unit_cfg_id === unitCfgId);
  return stack?.count ?? 0;
}

/** 出征表单客户端校验（不发 RPC）。 */
export function validateMarchForm(input: MarchFormValidationInput): MarchFormValidationResult {
  const errors: string[] = [];
  const toXParsed = parseWorldMapCoord(input.toXRaw, "X");
  const toYParsed = parseWorldMapCoord(input.toYRaw, "Y");
  if (typeof toXParsed === "string") errors.push(toXParsed);
  if (typeof toYParsed === "string") errors.push(toYParsed);

  const draft = [{ unitCfgId: input.unitCfgId ?? MARCH_FORM_INFANTRY_UNIT_CFG_ID,
    countRaw: input.marchCountRaw }, ...(input.extraTroops ?? [])];
  const troops: MarchTroop[] = [];
  const seen = new Set<number>();
  for (const { unitCfgId, countRaw } of draft) {
    if (!Number.isInteger(unitCfgId) || unitCfgId < 1 || unitCfgId > 12) {
      errors.push("请选择有效的出征兵种");
      continue;
    }
    const name = unitCfgId === 1 ? "步兵" : `${unitLabel(unitCfgId)}兵力`;
    if (seen.has(unitCfgId)) errors.push(`${unitLabel(unitCfgId)}已在编队中`);
    seen.add(unitCfgId);
    const count = parseMarchTroopCount(countRaw);
    if (count == null) {
      const value = Number(countRaw);
      errors.push(!countRaw.trim() ? `出征${name}不能为空`
        : value <= 0 ? `出征${name}须大于 0` : `出征${name}须为有效整数`);
      continue;
    }
    const available = availableMarchTroops(input.cityTroops, unitCfgId);
    if (count > available) errors.push(`出征${name}不能超过城内可用（当前 ${available}）`);
    troops.push({ unit_cfg_id: unitCfgId, count });
  }
  const marchCount = troops.reduce((sum, troop) => sum + troop.count, 0);

  if (typeof toXParsed === "number" && typeof toYParsed === "number") {
    const { cityX, cityY } = input;
    if (
      cityX != null &&
      cityY != null &&
      Number.isInteger(cityX) &&
      Number.isInteger(cityY) &&
      toXParsed === cityX &&
      toYParsed === cityY
    ) {
      errors.push("不能与己方城池同格");
    }
  }

  const heroValidated = validateMarchHeroSelection({
    heroIdRaw: input.heroIdRaw ?? "",
    ownedHeroes: input.ownedHeroes ?? [],
    localBusyHeroIds: input.localBusyHeroIds,
  });
  if (!heroValidated.ok) {
    errors.push(heroValidated.message);
  } else {
    const forceValidated = validateMarchHeroMarchForce(heroValidated.heroId);
    if (!forceValidated.ok) {
      errors.push(forceValidated.message);
    }
  }

  if (errors.length || !heroValidated.ok) {
    return { ok: false, message: errors.join("；") };
  }

  return {
    ok: true,
    toX: toXParsed as number,
    toY: toYParsed as number,
    marchCount,
    troops,
    heroId: heroValidated.heroId,
  };
}

/** 军事面板 `data-role="march-form-error"` 内联错误区。 */
export function setMarchFormErrorDisplay(formRoot: ParentNode | null | undefined, message: string | null): void {
  setPanelFormErrorDisplay(formRoot, "march", message);
}
