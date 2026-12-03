import { describe, expect, it } from "vitest";
import {
  chebyshevGridDistance,
  estimateMarchFoodCost,
  formatMarchFormSummary,
  marchDurationSecFromDistance,
  parseMarchPlanning,
  readMarchFormSnapshot,
  setMarchFormSummaryDisplay,
  syncMarchFormInlineFeedback,
  syncMarchOrderPreview,
} from "@/net/marchFormSummary";

describe("marchFormSummary", () => {
  it("chebyshevGridDistance matches server grid metric", () => {
    expect(chebyshevGridDistance(60, 60, 65, 60)).toBe(5);
    expect(chebyshevGridDistance(0, 0, 3, 4)).toBe(4);
  });

  it("marchDurationSecFromDistance uses M1 calibration at speed 50", () => {
    expect(marchDurationSecFromDistance(10, 50)).toBe(720);
    expect(marchDurationSecFromDistance(1, 50)).toBe(72);
  });

  it("limits the fill action by the selected commander and uses the server's effective unit speed", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <div data-role="march-order">
        <strong data-role="march-travel-time"></strong><strong data-role="march-capacity"></strong>
        <strong data-role="march-force-cost"></strong><p data-role="march-order-validation"></p>
        <button data-action="march-max"></button><progress max="1" data-role="march-troop-meter"></progress>
      </div>`;
    const planning = parseMarchPlanning({ travel_seconds_numerator: 3600,
      units: [{ unit_cfg_id: 12, speed: 90 }], base_command_capacity: 200, troops_per_command: 100, hero_force_cost: 10 });
    syncMarchOrderPreview(root, { toXRaw: "13", toYRaw: "14", unitCfgId: 12, heroIdRaw: "1",
      cityX: 10, cityY: 10, marchCountRaw: "450" }, {
      planning, destination: null, cityTroops: [{ unit_cfg_id: 12, count: 900 }], ready: true,
      commander: { heroId: 1, command: 2, force: 24 },
      validation: { ok: true, heroId: 1, marchCount: 450, troops: [{ unit_cfg_id: 12, count: 450 }], toX: 13, toY: 14 }, nowMs: 0, submitting: false,
    });
    expect(root.querySelector('[data-role="march-travel-time"]')?.textContent).toBe("2:40");
    expect(root.querySelector('[data-action="march-max"]')?.getAttribute("data-count")).toBe("400");
    expect(root.querySelector('[data-role="march-force-cost"]')?.textContent).toBe("本次 10 · 当前 24");
    expect(root.querySelector('[data-role="march-troop-meter"]')?.getAttribute("data-short")).toBe("true");
    expect(root.querySelector('[data-role="march-order-validation"]')?.textContent).toContain("最多可带 400 人");
  });

  it("uses the slowest stack and reserves the other stack's share of command capacity", () => {
    const root = document.createElement("div");
    root.innerHTML = `<div data-role="march-order">
      <div data-march-primary><select data-field="march-unit"><option value="1">步兵</option>
        <option value="2" selected>骑兵</option></select><button data-action="march-max"></button></div>
      <div data-march-extra><select data-field="march-extra-unit"><option value="1" selected>步兵</option>
        <option value="2">骑兵</option></select><button data-action="march-max"></button></div>
      <div data-role="march-travel-time"></div><div data-role="march-speed"></div></div>`;
    const snapshot = { toXRaw: "11", toYRaw: "10", cityX: 10, cityY: 10,
      marchCountRaw: "15", heroIdRaw: "1", unitCfgId: 2, extraTroops: [{ unitCfgId: 1, countRaw: "25" }] };
    const troops = [{ unit_cfg_id: 2, count: 15 }, { unit_cfg_id: 1, count: 25 }];
    syncMarchOrderPreview(root, snapshot, {
      planning: { numerator: 3600, speeds: new Map([[1, 50], [2, 100]]), baseCommandCapacity: 20, troopsPerCommand: 30 },
      destination: null,
      cityTroops: [{ unit_cfg_id: 1, count: 100 }, { unit_cfg_id: 2, count: 100 }],
      ready: true, commander: { heroId: 1, command: 1 },
      validation: { ok: true, heroId: 1, marchCount: 40, troops, toX: 11, toY: 10 }, nowMs: 0, submitting: false,
    });
    expect(root.querySelector('[data-role="march-travel-time"]')?.textContent).toBe("1:12");
    expect(root.querySelector('[data-role="march-speed"]')?.textContent).toBe("50 · 步兵");
    expect(root.querySelector('[data-march-primary] [data-action="march-max"]')?.getAttribute("data-count")).toBe("25");
    expect(root.querySelector('[data-march-extra] [data-action="march-max"]')?.getAttribute("data-count")).toBe("35");
    expect(root.querySelector<HTMLOptionElement>('[data-march-primary] option[value="1"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLOptionElement>('[data-march-extra] option[value="2"]')?.disabled).toBe(true);
  });

  it("formatMarchFormSummary shows target, troops, CLIENT-047 ETA, and resource warn", () => {
    const now = 1_000;
    const ok = formatMarchFormSummary(
      {
        toXRaw: "65",
        toYRaw: "60",
        marchCountRaw: "50",
        unitCfgId: 1,
        cityX: 60,
        cityY: 60,
        wallet: { food: 3 },
      },
      now,
    );
    expect(ok.summaryLine).toContain("目标 (65,60)");
    expect(ok.summaryLine).toContain("步兵×50");
    expect(ok.summaryLine).toContain("剩余 6m");
    expect(ok.summaryLine).toContain("途粮约");
    expect(ok.resourceWarn).toBe(true);
    expect(ok.resourceWarnLine).toContain("粮持有量低于途粮估算");

    const ample = formatMarchFormSummary(
      {
        toXRaw: "65",
        toYRaw: "60",
        marchCountRaw: "50",
        unitCfgId: 1,
        cityX: 60,
        cityY: 60,
        wallet: { food: 10_000 },
      },
      now,
    );
    expect(ample.resourceWarn).toBe(false);
    expect(ample.resourceWarnLine).toBeNull();
  });

  it.each([3, 400, 5000])("labels food as a non-debit estimate with %i held", (food) => {
    const result = formatMarchFormSummary(
      {
        toXRaw: "160", toYRaw: "60", marchCountRaw: "200", heroIdRaw: "1",
        unitCfgId: 1, cityX: 60, cityY: 60, wallet: { food },
      },
      0,
    );
    expect(result.estimatedFoodCost).toBe(400);
    expect(result.summaryLine).toBe(
      "出征汇总：目标 (160,60) · 步兵×200 · 剩余 120m · 途粮约 400（仅估算，当前出征不扣粮）",
    );
    expect(result.resourceWarn).toBe(food < 400);
    expect(result.resourceWarnLine).toBe(
      food < 400 ? "粮持有量低于途粮估算（约 400，持 3）" : null,
    );
  });

  it("keeps the warning informational and clears it when the wallet reaches the estimate", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <input data-field="to-x" value="160" /><input data-field="to-y" value="60" />
      <input data-field="march-count" value="200" />
      <select data-field="march-hero"><option value="1" selected>将领</option></select>
      <p data-role="march-form-summary"></p>
      <p data-role="march-form-summary-warn" class="hidden"></p>
      <p data-role="march-form-error" class="hidden"></p>
    `;
    const summary = root.querySelector('[data-role="march-form-summary"]')!;
    const warning = root.querySelector('[data-role="march-form-summary-warn"]')!;
    for (const food of [3, 400, 3]) {
      syncMarchFormInlineFeedback(root, {
        cityX: 60, cityY: 60, cityTroops: [{ unit_cfg_id: 1, count: 300 }],
        ownedHeroes: [{ hero_id: 1, template_cfg_id: 1001, status: 1 }],
        wallet: { food }, clockMs: 0,
      });
      expect(summary.textContent).toContain("仅估算，当前出征不扣粮");
      expect(summary.classList.contains("resource-warn")).toBe(food < 400);
      expect(warning.classList.contains("hidden")).toBe(food >= 400);
      expect(warning.textContent).toBe(
        food < 400 ? "粮持有量低于途粮估算（约 400，持 3）" : "",
      );
      expect(root.querySelector('[data-role="march-form-error"]')?.textContent).toBe("");
    }
  });

  it("estimateMarchFoodCost scales with upkeep and duration", () => {
    expect(estimateMarchFoodCost(1, 50, 3600)).toBe(50);
    expect(estimateMarchFoodCost(1, 50, 3601)).toBe(100);
  });

  it("readMarchFormSnapshot and setMarchFormSummaryDisplay update DOM", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <input data-field="to-x" value="8" />
      <input data-field="to-y" value="9" />
      <input data-field="march-count" value="20" />
      <select data-field="march-hero"><option value="1" selected>将领</option></select>
      <p data-role="march-form-summary"></p>
      <p class="hidden" data-role="march-form-summary-warn"></p>
    `;
    const snap = readMarchFormSnapshot(root, { cityX: 60, cityY: 60, wallet: {} });
    expect(snap.toXRaw).toBe("8");
    expect(snap.marchCountRaw).toBe("20");

    const result = formatMarchFormSummary(snap, Date.now());
    setMarchFormSummaryDisplay(root, result);
    expect(root.querySelector('[data-role="march-form-summary"]')?.textContent).toContain(
      "出征汇总",
    );
  });

  it("syncMarchFormInlineFeedback refreshes summary and march-form-error on prefill", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <input data-field="to-x" value="60" />
      <input data-field="to-y" value="60" />
      <input data-field="march-count" value="50" />
      <select data-field="march-hero"><option value="1" selected>将领</option></select>
      <p data-role="march-form-summary"></p>
      <p class="hidden" data-role="march-form-error"></p>
    `;
    syncMarchFormInlineFeedback(root, {
      cityX: 60,
      cityY: 60,
      cityTroops: [{ unit_cfg_id: 1, count: 100 }],
      ownedHeroes: [{ hero_id: 1, template_cfg_id: 1001, status: 1 }],
      clockMs: 0,
    });
    expect(root.querySelector('[data-role="march-form-error"]')?.textContent).toContain(
      "不能与己方城池同格",
    );
  });
});
