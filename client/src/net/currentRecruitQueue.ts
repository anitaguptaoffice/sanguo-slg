import { unitLabel } from "./militaryFormat";
import { formatUpgradeRemaining } from "./hudFormat";
import type { TroopRecruitSpec } from "./troopRecruitCatalog";

type CurrentRecruitJob = {
  queue_id: number;
  unit_cfg_id: number;
  count: number;
  status: 0 | 1;
  finish_at_ms: number;
  start_at_ms?: number;
};

export type CurrentRecruitRule = TroopRecruitSpec & { maxCount: number };

export type CurrentRecruitQueue = {
  jobs: CurrentRecruitJob[];
  hasMore: boolean;
  clock?: { serverMs: number; receivedAt: number };
  rules?: CurrentRecruitRule[];
};

function isTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= -62135596800000 && value <= 253402300799999;
}

function parseRules(value: unknown): CurrentRecruitRule[] | undefined {
  if (!Array.isArray(value) || value.length !== 12) return undefined;
  const rules: CurrentRecruitRule[] = [];
  for (const entry of value) {
    const { unit_cfg_id, cost_per_unit, seconds_per_unit, max_count = 0 } = entry ?? {};
    if (unit_cfg_id !== rules.length + 1 || !cost_per_unit ||
        !Number.isSafeInteger(seconds_per_unit) || seconds_per_unit <= 0 ||
        !Number.isInteger(max_count) || max_count < 0 || max_count > 2147483647) return undefined;
    const { food = 0, wood = 0, stone = 0, iron = 0 } = cost_per_unit;
    if (![food, wood, stone, iron].every(cost => Number.isSafeInteger(cost) && cost >= 0)) return undefined;
    rules.push({ unitCfgId: unit_cfg_id, recruitCostPerUnit: { food, wood, stone, iron }, secPerUnit: seconds_per_unit, maxCount: max_count });
  }
  return rules;
}

/** An absent or invalid read is unavailable; only a present empty view means zero pending. */
export function parseCurrentRecruitQueue(value: unknown): CurrentRecruitQueue | null {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return null;
  const { jobs = [], has_more = false, server_now_ms, rules } = value as {
    jobs?: unknown; has_more?: unknown; server_now_ms?: number; rules?: unknown;
  };
  if (!Array.isArray(jobs) || jobs.length > 64 || typeof has_more !== "boolean" ||
      has_more && jobs.length !== 64) return null;
  const validated: CurrentRecruitJob[] = [];
  let previous = 0;
  for (const row of jobs) {
    const { queue_id, unit_cfg_id, count, status = 0, finish_at_ms, start_at_ms } = row ?? {};
    const expected = validated.length === 0 ? 1 : 0;
    if (!Number.isSafeInteger(queue_id) || queue_id <= previous ||
        !Number.isInteger(unit_cfg_id) || unit_cfg_id < 1 || unit_cfg_id > 12 ||
        !Number.isInteger(count) || count <= 0 || count > 2147483647 || status !== expected ||
        !isTimestamp(finish_at_ms)) return null;
    const job: CurrentRecruitJob = { queue_id, unit_cfg_id, count, status: expected, finish_at_ms };
    if (start_at_ms && isTimestamp(start_at_ms) && start_at_ms < finish_at_ms) job.start_at_ms = start_at_ms;
    validated.push(job);
    previous = queue_id;
  }
  const queue: CurrentRecruitQueue = { jobs: validated, hasMore: has_more };
  if (server_now_ms && isTimestamp(server_now_ms)) {
    queue.clock = { serverMs: server_now_ms, receivedAt: performance.now() };
  }
  const parsedRules = parseRules(rules);
  if (parsedRules) queue.rules = parsedRules;
  return queue;
}

function createQueueRow(queueId: string): HTMLLIElement {
  const row = document.createElement("li");
  row.className = "queue-list-row recruit-training-row";
  row.dataset.queueId = queueId;
  row.innerHTML = '<strong></strong><span class="recruit-queue-timing"></span><progress max="1" hidden></progress>';
  return row;
}

/** A pending row stays visible until the server confirms completion. */
export function renderCurrentRecruitQueue(list: Element, queue: CurrentRecruitQueue | null, nowMs?: number): void {
  const clock = queue?.clock;
  const now = nowMs ?? (clock ? clock.serverMs + Math.max(0, performance.now() - clock.receivedAt) : Date.now());
  const existing = new Map(Array.from(list.children, row => [(row as HTMLElement).dataset.queueId, row]));
  const rows: Element[] = [];
  for (const job of queue?.jobs ?? []) {
    const id = String(job.queue_id);
    const row = existing.get(id) ?? createQueueRow(id);
    const name = row.querySelector("strong")!;
    const timing = row.querySelector(".recruit-queue-timing")!;
    const progress = row.querySelector("progress")!;
    const unit = unitLabel(job.unit_cfg_id);
    const label = `${unit} × ${job.count.toLocaleString("zh-CN")}`;
    const active = job.status === 1;
    const remaining = formatUpgradeRemaining(job.finish_at_ms, now);
    const start = job.start_at_ms;
    const value = active && start !== undefined
      ? Math.min(1, Math.max(0, (now - start) / (job.finish_at_ms - start))) : null;
    const percent = value === null ? "" : ` · ${Math.floor(value * 100)}%`;
    const detail = active ? `训练中 · ${remaining ?? "等待结算"}${percent}`
      : remaining ? `等待 · 预计 ${remaining.replace("剩 ", "")} 后完成` : "等待";
    if (name.textContent !== label) name.textContent = label;
    if (timing.textContent !== detail) timing.textContent = detail;
    progress.hidden = value === null;
    if (value !== null) {
      progress.setAttribute("aria-label", `${unit}训练进度`);
      if (progress.value !== value) progress.value = value;
    }
    rows.push(row);
  }
  if (!rows.length || queue?.hasMore) {
    const note = existing.get(undefined) ?? document.createElement("li");
    note.className = "queue-list-empty";
    const message = queue?.hasMore ? "还有更多排队任务" : queue ? "暂无募兵" : "募兵队列待同步";
    if (note.textContent !== message) note.textContent = message;
    rows.push(note);
  }
  list.classList.remove("hidden");
  if (list.children.length !== rows.length || rows.some((row, i) => list.children[i] !== row)) {
    list.replaceChildren(...rows);
  }
}
