import type { HeroSummary } from "@/net/heroMailState";
import { resetCenterPanelViewportScroll } from "./contentPanelScroll";
import {
  CITY_CHIEF_MARCH_BLOCK_MESSAGE,
  type CityChiefSubmitPhase,
  type CityChiefView,
  cityChiefAppointButtonDisabled,
  cityChiefClearButtonDisabled,
  formatCityChiefCurrentLine,
  formatCityChiefHeroOptionLabel,
  formatCityChiefProductionBonus,
  isHeroBlockedForCityChief,
} from "@/net/cityChiefOffice";

export type CityCivicView = {
  name?: string;
  population?: number;
  population_cap?: number;
  morale?: number;
  tax_rate?: number;
  work_rate?: number;
  effective_work_rate?: number;
  idle_population?: number;
  troops?: number;
  food_upkeep_per_hour?: number;
  gold_per_hour?: number;
  gold?: number;
  target_morale?: number;
  pacify_gold_cost?: number;
  pacify_morale_gain?: number;
  levy_resource_gain?: number;
  levy_morale_loss?: number;
};

type HallView = "upgrade" | "civic" | "chief" | "realm";
const rateFields = ["tax", "work"] as const;
type Rate = typeof rateFields[number];
const decreeActions: Readonly<Record<string, number>> = {
  "decree-tax": 1, "decree-work": 2, "decree-pacify": 3, "decree-levy": 4, "decree-rename": 5,
};

export type MainCityCityOfficePanelHandlers = {
  onAppoint: (heroId: number) => void;
  onClear: () => void;
  onCivicDecree?: (decree: number, value: number, name: string) => void | Promise<void>;
  onCivicRefresh?: () => void;
};

export class MainCityCityOfficePanel {
  private section!: HTMLElement;
  private buildingRoot!: HTMLElement;
  private navigation!: HTMLElement;
  private selectionTouched = false;
  private phase: CityChiefSubmitPhase = "idle";
  private chief: CityChiefView | null = null;
  private civic: CityCivicView | null = null;
  private civicLoading = false;
  private pendingDecree: number | null = null;
  private heroes: HeroSummary[] = [];
  private marchingHeroIds = new Set<number>();

  constructor(private readonly handlers: MainCityCityOfficePanelHandlers) {}

  mountInto(buildingPanelRoot: HTMLElement): void {
    this.selectionTouched = false;
    const scroll = buildingPanelRoot.querySelector('[data-role="building-scroll"]');
    if (!scroll) return;
    this.buildingRoot = buildingPanelRoot;
    this.navigation = document.createElement("nav");
    this.navigation.className = "hall-view-switch";
    this.navigation.hidden = true;
    this.navigation.setAttribute("aria-label", "官府功能");
    this.navigation.innerHTML = `
      <button type="button" data-hall-view="upgrade">升级</button>
      <button type="button" data-hall-view="civic">民政</button>
      <button type="button" data-hall-view="chief">城主</button>
      <button type="button" data-hall-view="realm">疆域</button>
    `;
    this.navigation.addEventListener("click", event => {
      const tab = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-hall-view]");
      if (tab) this.selectHallView(tab.dataset.hallView as HallView);
    });
    scroll.before(this.navigation);
    this.section = document.createElement("div");
    this.section.className = "city-office-section hidden";
    this.section.dataset.role = "city-office-section";
    this.section.innerHTML = `
      <section class="hall-chief" data-role="hall-chief" hidden>
        <div class="hall-card">
          <strong data-role="city-chief-current"></strong><p data-role="city-chief-bonus"></p>
          <label>任命将领 <select data-role="city-chief-hero-select"></select></label>
          <div class="hall-actions">
            <button type="button" class="art-btn-primary" data-action="appoint-chief">任命城主</button>
            <button type="button" data-action="clear-chief">卸任城主</button>
          </div>
          <p class="march-form-error-sibling hidden" data-role="city-chief-form-error" role="alert"></p>
        </div>
      </section>
      <section class="hall-civic" data-role="city-civic-section" hidden>
        <div class="hall-civic-heading"><h4 data-role="civic-city-name">民政</h4>
          <button type="button" data-action="refresh-civic">刷新</button>
        </div>
        <div class="hall-civic-stats" data-role="civic-snapshot" hidden>
          <div class="hall-card">
            <div class="hall-card-line"><span>人口</span><strong data-civic-value="population"></strong></div>
            <progress data-civic-meter="population" aria-label="人口容量" max="1"></progress>
            <small data-civic-value="idle"></small>
          </div>
          <div class="hall-card">
            <div class="hall-card-line"><span>民心</span><strong data-civic-value="morale"></strong></div>
            <progress data-civic-meter="morale" aria-label="城池民心" max="100"></progress>
            <small data-civic-value="target-morale"></small>
          </div>
          <div class="hall-card">
            <div class="hall-card-line"><span>实际开工率</span><strong data-civic-value="effective-work"></strong></div>
            <progress data-civic-meter="work" aria-label="实际开工率" max="100"></progress>
            <small data-civic-value="work-detail"></small>
          </div>
          <div class="hall-card hall-civic-income">
            <div class="hall-card-line"><span>每小时税金</span><strong data-civic-value="tax-income"></strong></div>
            <small data-civic-value="gold"></small>
            <small data-civic-value="upkeep"></small>
          </div>
        </div>
        <p class="hall-civic-feedback" data-role="civic-feedback" role="status"></p>
        <div class="hall-civic-controls" data-role="civic-controls" hidden>
          <div class="hall-card">${rateControl("tax", "税率", 0, 30)}${rateControl("work", "开工率", 20, 100)}</div>
          <div class="hall-decree-pair">
            <div class="hall-card"><strong>安抚百姓</strong><p data-civic-value="pacify"></p>
              <button type="button" data-action="decree-pacify">安抚</button>
            </div>
            <div class="hall-card"><strong>征收物资</strong><p data-civic-value="levy"></p>
              <button type="button" data-action="decree-levy">征收</button>
            </div>
          </div>
          <div class="hall-card hall-rename"><label>城池名称
            <input type="text" data-field="civic-name" autocomplete="off" aria-describedby="hall-city-name-error">
          </label><button type="button" data-action="decree-rename">改名</button>
            <p class="hall-rate-error" id="hall-city-name-error" data-civic-value="rename-error"></p>
          </div>
        </div>
      </section>`;
    const upgradeCard = scroll.querySelector(".building-detail-card");
    if (upgradeCard) upgradeCard.after(this.section);
    else scroll.prepend(this.section);
    this.section.addEventListener("click", (ev) => this.onClick(ev));
    this.section.addEventListener("input", event => {
      const element = event.target as HTMLInputElement;
      const rate = element.dataset.civicSlider as Rate | undefined;
      if (rate) this.civicInput(rate)!.value = element.value;
      if (element.matches("[data-field^='civic-'], [data-civic-slider]")) this.renderCivicControls();
    });
    this.section.addEventListener("change", (ev) => {
      const select = ev.target as HTMLSelectElement;
      if (select.dataset.role !== "city-chief-hero-select" || select.disabled) return;
      this.selectionTouched = true;
      this.setFormError(null);
      this.render();
    });
    this.selectHallView("upgrade");
    this.renderCivic();
    this.render();
  }

  setVisibleForHallSlot(slotKey: string | null): void {
    if (!this.section) return;
    const show = slotKey === "hall";
    this.section.classList.toggle("hidden", !show);
    this.navigation.hidden = !show;
    if (show) this.selectHallView("upgrade");
    else delete this.buildingRoot.dataset.hallSection;
    if (!show) this.setFormError(null);
    else this.render();
  }

  setPhase(phase: CityChiefSubmitPhase): void {
    this.phase = phase;
    this.render();
  }

  setCivicView(view: CityCivicView | null): void {
    const previous = this.civic;
    this.civic = view;
    if (view) {
      for (const key of rateFields) {
        const input = this.civicInput(key);
        if (input && (!previous || input.value === String(this.civicRate(previous, key)))) {
          input.value = String(this.civicRate(view, key));
        }
      }
      const name = this.civicInput("name");
      if (name && (!previous || name.value === (previous.name ?? ""))) name.value = view.name ?? "";
    }
    this.renderCivic();
  }

  setCivicLoading(loading: boolean): void {
    this.civicLoading = loading;
    this.renderCivicControls();
  }

  isCivicDecreePending(): boolean {
    return this.pendingDecree !== null;
  }

  setCivicFeedback(message: string, error = false): void {
    const el = this.section?.querySelector<HTMLElement>('[data-role="civic-feedback"]');
    if (!el) return;
    el.textContent = message;
    el.dataset.error = String(error);
  }

  private selectHallView(view: HallView): void {
    this.buildingRoot.dataset.hallSection = view;
    for (const tab of this.navigation.querySelectorAll<HTMLButtonElement>("[data-hall-view]")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.hallView === view));
    }
    this.section.querySelector<HTMLElement>('[data-role="hall-chief"]')!.hidden = view !== "chief";
    this.section.querySelector<HTMLElement>('[data-role="city-civic-section"]')!.hidden = view !== "civic";
    resetCenterPanelViewportScroll(this.buildingRoot);
  }

  setChiefView(view: CityChiefView | null): void {
    this.chief = view;
    this.render();
  }

  setHeroes(heroes: HeroSummary[]): void {
    this.heroes = heroes;
    this.render();
  }

  setMarchingHeroIds(ids: ReadonlySet<number>): void {
    this.marchingHeroIds = new Set(ids);
    this.render();
  }

  setFormError(message: string | null): void {
    const el = this.section?.querySelector('[data-role="city-chief-form-error"]');
    if (!el) return;
    el.textContent = message?.trim() ?? "";
    el.classList.toggle("hidden", !message?.trim());
  }

  getSelectedHeroId(): number {
    const sel = this.section?.querySelector<HTMLSelectElement>('[data-role="city-chief-hero-select"]');
    return Number(sel?.value ?? 0) || 0;
  }

  private onClick(ev: Event): void {
    const btn = (ev.target as HTMLElement).closest("button");
    if (!btn || btn.disabled) return;
    if (btn.getAttribute("data-action") === "appoint-chief") {
      const heroId = this.getSelectedHeroId();
      if (isHeroBlockedForCityChief(heroId, this.marchingHeroIds)) {
        this.setFormError(CITY_CHIEF_MARCH_BLOCK_MESSAGE);
        return;
      }
      this.handlers.onAppoint(heroId);
      return;
    }
    if (btn.dataset.action === "clear-chief") {
      this.handlers.onClear();
      return;
    }
    if (btn.dataset.action === "refresh-civic") {
      this.handlers.onCivicRefresh?.();
      return;
    }
    const decree = decreeActions[btn.dataset.action ?? ""];
    if (decree) void this.submitDecree(decree);
  }

  private renderCivic(): void {
    if (!this.section) return;
    const view = this.civic;
    this.section.querySelector('[data-role="civic-city-name"]')!.textContent = view?.name || "民政";
    this.section.querySelector<HTMLElement>('[data-role="civic-snapshot"]')!.hidden = !view;
    this.section.querySelector<HTMLElement>('[data-role="civic-controls"]')!.hidden = !view;
    if (view) {
      const population = view.population ?? 0;
      const cap = view.population_cap ?? 0;
      const actualWork = view.effective_work_rate ?? 0;
      this.civicText("population", `${formatNumber(population)} / ${formatNumber(cap)}`);
      this.civicText("idle", `空闲人口 ${formatNumber(view.idle_population)}`);
      this.civicText("morale", formatNumber(view.morale));
      this.civicText("target-morale", view.target_morale == null ? "" : `当前税率下趋向 ${view.target_morale}`);
      this.civicText("effective-work", `${actualWork}%`);
      this.civicText("work-detail", actualWork < (view.work_rate ?? 0)
        ? `设为 ${view.work_rate}% · 人手不足` : "");
      this.civicText("tax-income", `+${formatNumber(view.gold_per_hour)} 金`);
      this.civicText("gold", `持有黄金 ${formatNumber(view.gold)}`);
      this.civicText("upkeep", `驻军 ${formatNumber(view.troops)} · 每小时耗粮 ${formatNumber(view.food_upkeep_per_hour)}`);
      this.civicMeter("population", population, Math.max(1, cap));
      this.civicMeter("morale", view.morale ?? 0, 100);
      this.civicMeter("work", actualWork, 100);
      const goldCost = view.pacify_gold_cost;
      const short = goldCost == null ? 0 : Math.max(0, goldCost - (view.gold ?? 0));
      this.civicText("pacify", goldCost == null ? "" :
        `消耗 ${goldCost} 金 · 民心 +${view.pacify_morale_gain ?? 0}${short ? ` · 还差 ${short} 金` : ""}`);
      this.civicText("levy", view.levy_resource_gain == null ? "" :
        `粮食、木材各 +${formatNumber(view.levy_resource_gain)} · 民心 −${view.levy_morale_loss ?? 0}`);
    }
    this.renderCivicControls();
  }

  private renderCivicControls(): void {
    if (!this.section) return;
    const view = this.civic;
    const busy = this.civicLoading || this.pendingDecree !== null;
    this.section.querySelector<HTMLButtonElement>('[data-action="refresh-civic"]')!.disabled = busy;
    if (!view) return;
    for (const key of rateFields) {
      const input = this.civicInput(key)!;
      const slider = this.section.querySelector<HTMLInputElement>(`[data-civic-slider="${key}"]`)!;
      const current = this.civicRate(view, key);
      const valid = input.value !== "" && input.validity.valid;
      slider.value = valid ? input.value : String(current);
      input.disabled = slider.disabled = busy;
      this.civicText(`current-${key}`, `已生效 ${current}%`);
      this.civicText(`range-${key}`, valid ? "" : `请输入 ${input.min}–${input.max} 之间的整数`);
      this.setDecreeButton(`decree-${key}`, busy || !valid || input.valueAsNumber === current);
    }
    const name = this.civicInput("name")!;
    name.disabled = busy;
    const title = name.value.trim();
    const nameTooLong = [...title].length > 16;
    this.civicText("rename-error", nameTooLong ? "城名最多 16 个字" : "");
    this.setDecreeButton("decree-rename", busy || !title || title === view.name || nameTooLong);
    this.setDecreeButton("decree-pacify", busy || (view.gold ?? 0) < (view.pacify_gold_cost ?? 0));
    this.setDecreeButton("decree-levy", busy);
  }

  private async submitDecree(decree: number): Promise<void> {
    if (this.civicLoading || this.pendingDecree !== null || !this.civic || !this.handlers.onCivicDecree) return;
    const value = decree === 1 ? this.civicInput("tax")!.valueAsNumber :
      decree === 2 ? this.civicInput("work")!.valueAsNumber : 0;
    const name = this.civicInput("name")!.value.trim();
    this.pendingDecree = decree;
    this.setCivicFeedback("正在执行政令…");
    this.renderCivicControls();
    try {
      await this.handlers.onCivicDecree(decree, value, name);
    } catch {
      this.setCivicFeedback("暂未确认政令结果，请刷新核对。", true);
    } finally {
      this.pendingDecree = null;
      this.renderCivicControls();
    }
  }

  private civicRate(view: CityCivicView, key: Rate): number {
    return key === "tax" ? view.tax_rate ?? 0 : view.work_rate ?? 100;
  }

  private civicInput(key: Rate | "name"): HTMLInputElement | null {
    return this.section?.querySelector<HTMLInputElement>(`[data-field="civic-${key}"]`) ?? null;
  }

  private civicText(key: string, value: string): void {
    this.section.querySelector(`[data-civic-value="${key}"]`)!.textContent = value;
  }

  private civicMeter(key: string, value: number, max: number): void {
    const meter = this.section.querySelector<HTMLProgressElement>(`[data-civic-meter="${key}"]`)!;
    meter.max = max;
    meter.value = value;
  }

  private setDecreeButton(action: string, disabled: boolean): void {
    this.section.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.disabled = disabled;
  }

  private render(): void {
    if (!this.section || this.section.classList.contains("hidden")) return;
    const currentEl = this.section.querySelector('[data-role="city-chief-current"]');
    const bonusEl = this.section.querySelector<HTMLElement>('[data-role="city-chief-bonus"]');
    const sel = this.section.querySelector<HTMLSelectElement>('[data-role="city-chief-hero-select"]');
    const appointBtn = this.section.querySelector<HTMLButtonElement>('[data-action="appoint-chief"]');
    const clearBtn = this.section.querySelector<HTMLButtonElement>('[data-action="clear-chief"]');
    if (!currentEl || !bonusEl || !sel || !appointBtn || !clearBtn) return;

    if (this.phase === "loading") {
      currentEl.textContent = "城主信息加载中…";
      bonusEl.textContent = "";
      bonusEl.hidden = true;
      sel.disabled = appointBtn.disabled = clearBtn.disabled = true;
      return;
    }

    currentEl.textContent = this.phase === "uncertain"
      ? (this.chief ? `${formatCityChiefCurrentLine(this.chief, this.heroes)}（上次记录，待核实）` : "城主状态待核实")
      : formatCityChiefCurrentLine(this.chief, this.heroes);
    bonusEl.textContent = formatCityChiefProductionBonus(this.chief);
    bonusEl.hidden = !bonusEl.textContent;
    const prev = sel.value;
    sel.innerHTML = "";
    sel.disabled = this.phase !== "idle";
    const ph = document.createElement("option");
    ph.value = "";
    ph.textContent = this.heroes.length ? "选择将领" : "暂无将领";
    sel.appendChild(ph);
    for (const h of this.heroes) {
      const id = h.hero_id ?? 0;
      if (id <= 0) continue;
      const opt = document.createElement("option");
      opt.value = String(id);
      const blocked = isHeroBlockedForCityChief(id, this.marchingHeroIds);
      opt.textContent = formatCityChiefHeroOptionLabel(h) + (blocked ? " · 出征中" : "");
      opt.disabled = blocked;
      sel.appendChild(opt);
    }
    const chiefId = this.chief?.hero_id ?? 0;
    if (this.selectionTouched) {
      sel.value = [...sel.options].some((o) => o.value === prev) ? prev : "";
    } else if (chiefId > 0 && [...sel.options].some((o) => o.value === String(chiefId))) {
      sel.value = String(chiefId);
    }

    const selectedId = this.getSelectedHeroId();
    appointBtn.disabled = cityChiefAppointButtonDisabled(this.phase, selectedId, this.marchingHeroIds);
    clearBtn.disabled = cityChiefClearButtonDisabled(this.phase, this.chief);
    appointBtn.textContent = this.phase === "appointing" ? "任命中…" : "任命城主";
    clearBtn.textContent = this.phase === "clearing" ? "卸任中…" : "卸任城主";
  }
}

function formatNumber(value: number | undefined): string {
  return Number(value ?? 0).toLocaleString("zh-CN");
}

function rateControl(key: Rate, label: string, min: number, max: number): string {
  return `<section class="hall-rate">
    <div class="hall-card-line"><strong>${label}</strong><small data-civic-value="current-${key}"></small></div>
    <div class="hall-rate-controls">
      <input type="range" data-civic-slider="${key}" min="${min}" max="${max}" aria-label="调整${label}">
      <label class="hall-rate-number"><input type="number" data-field="civic-${key}" min="${min}" max="${max}"
        step="1" aria-label="${label}百分比"><span aria-hidden="true">%</span></label>
      <button type="button" data-action="decree-${key}">应用</button>
    </div>
    <p class="hall-rate-error" data-civic-value="range-${key}"></p>
  </section>`;
}
