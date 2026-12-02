import { expect, it, vi } from "vitest";
import type { GatewayPort } from "./GatewayClient";
import type { MainCitySession } from "./bootstrapSession";
import { parseCurrentRecruitQueue, renderCurrentRecruitQueue } from "./currentRecruitQueue";
import { decodeGatewayResponse } from "./decodeGatewayResponse";
import { getTypes } from "./loadProto";
import { QueuePanels } from "@/ui/QueuePanels";

const active = {
  queue_id: 41, unit_cfg_id: 1, count: 5, status: 1, finish_at_ms: Date.UTC(2020, 0, 1),
};
const waiting = { ...active, queue_id: 42, status: 0, finish_at_ms: 0 };

it("preserves the Go empty-wire encoding and the distinction from absence", () => {
  const type = getTypes().GetCityStateResponse;
  const absent = decodeGatewayResponse(type, new Uint8Array());
  const present = decodeGatewayResponse(type, Uint8Array.of(0x2a, 0));
  expect(parseCurrentRecruitQueue(absent.recruit_queue)).toBeNull();
  expect(parseCurrentRecruitQueue(present.recruit_queue)).toEqual({ jobs: [], hasMore: false });
});

it("validates a decoded authoritative prefix and preserves queue-ID order over finish time", () => {
  const type = getTypes().GetCityStateResponse;
  const input = type.fromObject({ recruit_queue: { jobs: [active, waiting] } });
  const state = decodeGatewayResponse(type, type.encode(input).finish());
  expect(parseCurrentRecruitQueue(state.recruit_queue)).toEqual({ jobs: [active, waiting], hasMore: false });
  const jobs = [active, ...Array.from({ length: 63 }, (_, i) => ({ ...waiting, queue_id: 42 + i }))];
  const queue = parseCurrentRecruitQueue({ jobs, has_more: true });
  expect(queue?.jobs).toHaveLength(64);
  const list = document.createElement("ul");
  renderCurrentRecruitQueue(list, queue);
  expect(list.lastElementChild?.textContent).toBe("还有更多排队任务");
});

it.each([
  { jobs: [waiting] },
  { jobs: [active, { ...waiting, queue_id: 41 }] },
  { jobs: [active, { ...waiting, status: 1 }] },
  { jobs: [active, { ...waiting, unit_cfg_id: 13 }] },
  { jobs: [active, { ...waiting, count: 2147483648 }] },
  { jobs: [{ ...active, queue_id: 9007199254740992 }] },
  { jobs: [{ ...active, finish_at_ms: 253402300800000 }] },
  { jobs: [active], has_more: true },
])("invalid data cannot claim queue authority %#", input => {
  expect(parseCurrentRecruitQueue(input)).toBeNull();
});

it("renders elapsed active and waiting work until an authoritative replacement arrives", () => {
  const list = document.createElement("ul");
  renderCurrentRecruitQueue(list, parseCurrentRecruitQueue({ jobs: [active, waiting] }));
  expect(list.querySelector('[data-queue-id="41"]')?.textContent).toContain("训练中");
  expect(list.querySelector('[data-queue-id="42"]')?.textContent).toContain("等待");
  expect(list.textContent).not.toContain("已完成");
  renderCurrentRecruitQueue(list, null);
  expect(list.textContent).toBe("募兵队列待同步");
  renderCurrentRecruitQueue(list, { jobs: [], hasMore: false });
  expect(list.textContent).toBe("暂无募兵");
});

it("displays updated remaining time from the stored finish without assigning troops", () => {
  const list = document.createElement("ul");
  const queue = parseCurrentRecruitQueue({ jobs: [active] });
  renderCurrentRecruitQueue(list, queue, active.finish_at_ms - 61_000);
  expect(list.textContent).toContain("剩 1:01");
  renderCurrentRecruitQueue(list, queue, active.finish_at_ms);
  expect(list.textContent).toContain("训练中 · 等待结算");
});

it("uses the server's start and clock for stable active meters across time and promotion", () => {
  const sample = active.finish_at_ms - 30000;
  const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
  try {
    const list = document.createElement("ul");
    const first = { ...active, start_at_ms: sample - 30000 };
    const next = { ...waiting, start_at_ms: active.finish_at_ms, finish_at_ms: active.finish_at_ms + 60000 };
    renderCurrentRecruitQueue(list, parseCurrentRecruitQueue({ jobs: [first, next], server_now_ms: sample }));
    const original = list.querySelector('[data-queue-id="41"] progress') as HTMLProgressElement;
    const waitingMeter = list.querySelector('[data-queue-id="42"] progress') as HTMLProgressElement;
    expect(original.value).toBe(0.5);
    expect(waitingMeter.hidden).toBe(true);
    expect(list.textContent).toContain("剩 0:30");

    const saved = parseCurrentRecruitQueue({ jobs: [first, next], server_now_ms: sample });
    clock.mockReturnValue(11000);
    renderCurrentRecruitQueue(list, saved);
    expect(list.querySelector('[data-queue-id="41"] progress')).toBe(original);
    expect(original.value).toBeCloseTo(2 / 3);
    expect(list.textContent).toContain("剩 0:20");

    const promoted = { ...next, status: 1, start_at_ms: sample + 10000, finish_at_ms: sample + 70000 };
    renderCurrentRecruitQueue(list, parseCurrentRecruitQueue({ jobs: [promoted], server_now_ms: sample + 10000 }));
    expect(original.isConnected).toBe(false);
    expect(list.querySelector("progress")).toBe(waitingMeter);
    expect(waitingMeter.hidden).toBe(false);
    expect(waitingMeter.value).toBe(0);
  } finally {
    clock.mockRestore();
  }
});

it("keeps the prepared queue section visible without any local or building jobs", () => {
  const mount = document.createElement("div");
  const session: MainCitySession = {
    serverId: 1, player: {}, wallet: {}, cityId: 1, cityName: "城池",
    buildings: [], cityTroops: [], bag: [],
    currentRecruitQueue: parseCurrentRecruitQueue({ jobs: [active, waiting] }),
  };
  const gateway = { preparedRecruit: true } as GatewayPort;
  const panel = new QueuePanels(mount, gateway, () => session, {}, () => {}, () => {}, () => {});
  panel.attach();
  panel.open();
  const section = mount.querySelector('[data-role="queue-military-section"]')!;
  const list = section.querySelector('[data-role="queue-recruit-list"]')!;
  expect(section.classList.contains("hidden")).toBe(false);
  expect(list.textContent).toContain("训练中");
  expect(list.textContent).toContain("等待");
  session.currentRecruitQueue = null;
  panel.tick(1);
  expect(list.textContent).toBe("募兵队列待同步");
  session.currentRecruitQueue = parseCurrentRecruitQueue({});
  panel.tick(1);
  expect(section.classList.contains("hidden")).toBe(false);
  expect(list.textContent).toBe("暂无募兵");
});
