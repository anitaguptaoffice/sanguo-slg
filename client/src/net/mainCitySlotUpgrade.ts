import type { CityBuilding } from "@/net/bootstrapSession";
import { formatUpgradeRemaining } from "@/net/hudFormat";

export const QUEUE_BUILD_ROW_ID_PREFIX = "queue-build-row-";

/** 画布槽位 overlay 文案输入（`GetCityState.buildings[]` 子集字段）。 */
export type SlotOverlayLabelInput = Pick<CityBuilding, "level" | "upgrade_finish_at_ms">;

/**
 * 七槽扫读标签：`Lv.N`，升级进行中追加 ETA（与 {@link formatUpgradeRemainingAbbrev} 同口径）。
 * 空闲槽位与 `upgrade_finish_at_ms` 缺省或 ≤ now 一致，仅展示等级。
 */
export function formatSlotOverlayLabel(
  slot: SlotOverlayLabelInput | undefined,
  nowMs = Date.now(),
): string {
  const lv = Math.max(0, slot?.level ?? 0);
  const finish = slot?.upgrade_finish_at_ms ?? 0;
  if (finish > nowMs) {
    const eta = formatUpgradeRemainingAbbrev(finish, nowMs);
    if (eta) return `Lv${lv} · ${eta}`;
  }
  return `Lv${lv}`;
}

/** 队列建造行 DOM id，与槽位 `slot_key` 一一对应（深链高亮）。 */
export function queueBuildRowDomId(slotKey: string): string {
  const key = slotKey.trim();
  return `${QUEUE_BUILD_ROW_ID_PREFIX}${key || "?"}`;
}

/** 与 {@link formatUpgradeRemaining} 同口径的剩余时间，去掉「剩 」前缀供画布标签缩写。 */
export function formatUpgradeRemainingAbbrev(
  finishAtMs: number | undefined,
  nowMs = Date.now(),
): string | null {
  const full = formatUpgradeRemaining(finishAtMs, nowMs);
  if (!full) return null;
  return full.startsWith("剩 ") ? full.slice(2) : full;
}

/** Use the same server timing as the construction queue. */
export function upgradeProgressRatio(building: CityBuilding, nowMs: number): number | null {
  const start = building.upgrade_started_at_ms ?? 0;
  const finish = building.upgrade_finish_at_ms ?? 0;
  if (!Number.isFinite(start) || !Number.isFinite(finish) || start <= 0 || finish <= start) return null;
  return Math.min(1, Math.max(0, (nowMs - start) / (finish - start)));
}
