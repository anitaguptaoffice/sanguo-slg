import { captureActor } from "@/net/actorContext";
import { openCenterPanel, toggleCenterPanel } from "@/ui/centerPanelForeground";
import { productPanelHeaderHtml, wireProductPanelChrome } from "@/ui/panelChromeHeader";
import type { AssetLoader } from "@/engine/AssetLoader";
import {
  applyPanelStateChrome,
  PANEL_STATE_LOADING_MESSAGE,
} from "@/engine/panelStateChrome";
import type { MainCitySession } from "@/net/bootstrapSession";
import type { GatewayPort } from "@/net/GatewayClient";
import type { BattleReportSummary, MarchSummary } from "@/net/militaryFormat";
import { readBattleReportTimeWindowFilterSession } from "@/net/battleReportListState";
import {
  applyMarchTargetAndRemember,
  marchTargetStatusMessage,
} from "@/net/marchTargetMemory";
import {
  citiesFromListPlayerCitiesResponse,
  formatCityCoords,
  formatPlayerCityLine,
  isCurrentMainCity,
  type PlayerCitySummary,
} from "@/net/worldFormat";
import {
  countMarchesAtCell,
  findPlayerCityAtGrid,
  formatWorldCityMarchDestCount,
  gridCellsMatch,
  WORLD_CITY_COORD_ONLY_CLASS,
  WORLD_CITY_ROW_MARCH_COUNT_CLASS,
  WORLD_CITY_ROW_MARCH_DEST_CLASS,
  WORLD_CITY_ROW_SELECTED_CLASS,
} from "@/ui/marchWorldListLink";
import { formatPanelGatewayErrorFromUnknown } from "@/net/contentFormValidation";
import { itemLabel } from "@/net/contentFormat";
import { formatUpgradeDurationSec } from "@/net/previewUpgradeCost";
import { heroTemplateLabel } from "@/net/heroMailState";
import { formatHeroStatusLabel, isHeroSelectableForMarch, type MarchHeroRow } from "@/net/marchHeroPick";
import { worldTileAssetId } from "@/scenes/worldMapArt";
import { resetCenterPanelViewportScroll } from "@/ui/contentPanelScroll";
import { buildWorldInfoCardSummary } from "@/ui/worldInfoCard";
import { formatWorldTileOccupationSummary } from "@/ui/worldTileInfoCard";
import {
  formatWorldTileMarchSummaryLine,
  WORLD_TILE_MARCH_SUMMARY_LINE_CLASS,
} from "@/ui/minimapMarchStack";
import { WORLD_TILE_INFO_CARD_CLASS } from "@/ui/minimapTileFocusLink";
import {
  applyWorldTileFocusPulse,
  shouldPulseWorldTileFocusOnSelect,
  type WorldTileGridSelectionSource,
} from "@/ui/worldTileSelectionSync";

export type MarchTargetSink = {
  /** 出征表单容器（含 data-field to-x / to-y）；可选。 */
  marchFormRoot?: ParentNode | null;
  /** 填入成功后回调（如打开军事面板、更新 HUD 状态）。 */
  onFilled?: (x: number, y: number) => void;
};

export const WORLD_TILE_FOCUS_PULSE_CLASS = "world-tile-focus-pulse";
export const WORLD_TILE_FOCUS_PULSE_MS = 2000;

export type WorldPanelsOptions = {
  /** 世界列表点选格点变化（用于军情列表目的格筛选）。 */
  onGridSelectionChange?: (grid: { x: number; y: number } | null) => void;
  /** ListMarches 快照（只读计数，无新 RPC）。 */
  getMarchesSnapshot?: () => MarchSummary[];
  /** 点击「指向此格的行军 N 条」时选中军情首条匹配行。 */
  onMarchCountClick?: (grid: { x: number; y: number }) => void;
  /** 信息卡「打开军情」深链。 */
  onViewMarchesAtGrid?: (grid: { x: number; y: number }) => void;
  /** 战报列表快照（只读，格点关联最近战报）。 */
  getBattleReportsSnapshot?: () => BattleReportSummary[];
  /** 信息卡「打开战报筛选」深链。 */
  onViewBattleReportsAtGrid?: (grid: { x: number; y: number }, hintReportId?: number) => void;
  /** CLIENT-129 信息卡 loading/error 九宫（可选）。 */
  assets?: AssetLoader;
  /** 信息卡点击：居中小地图视口（不新 world RPC）。 */
  onCenterMinimapAtGrid?: (grid: { x: number; y: number }) => void;
  /** 军情列表当前选中行军（只读对照互高亮，CLIENT-237）。 */
  getSelectedIntelMarch?: () => MarchSummary | null;
  /** 军情面板根节点（互高亮 DOM 查询）。 */
  getIntelPanelRoot?: () => ParentNode | null;
  onOwnedFieldEconomyChanged?: () => void;
  onLocateOwnedField?: (x: number, y: number) => void;
};

export class WorldPanels {
  private panel!: HTMLElement;
  private cities: PlayerCitySummary[] = [];
  private selectedGrid: { x: number; y: number } | null = null;
  private marchDestHighlight: { x: number; y: number } | null = null;
  private citiesLoading = false;
  private citiesLoadError: string | null = null;
  private citiesReadVersion = 0;
  private citiesOwner: (() => boolean) | null = null;
  private ownedFields: OwnedField[] = [];
  private ownedFieldsOwner: (() => boolean) | null = null;
  private fieldGathers: FieldGather[] = [];
  private fieldReadVersion = 0;
  private fieldRules: FieldRules = {};
  private fieldError = "";
  private fieldLoading = false;
  private fieldFocus: string | null = null;
  private gatherSetup: string | null = null;
  private gatherHero: number | null = null;
  private gatherRoster: MarchHeroRow[] | null = null;
  private gatherRosterVersion = 0;
  private gatherRosterFailed = false;
  private fieldMutation: object | null = null;
  private fieldFeedback = "";
  private fieldReceipt: FieldGatherWire["reward"];
  private gatherTickSecond = -1;

  constructor(
    private readonly mount: HTMLElement,
    private readonly gateway: GatewayPort,
    private getSession: () => MainCitySession | null,
    private readonly marchTarget: MarchTargetSink,
    private onStatus: (msg: string) => void,
    private readonly options?: WorldPanelsOptions,
  ) {}

  attach(): void {
    this.detach();
    this.cities = [];
    this.citiesOwner = null;
    this.citiesLoading = false;
    this.citiesLoadError = null;
    this.ownedFields = [];
    this.ownedFieldsOwner = null;
    this.fieldGathers = [];
    this.fieldRules = {};
    this.fieldFocus = this.gatherSetup = null;
    this.fieldFeedback = this.fieldError = "";
    this.fieldReceipt = undefined;
    this.fieldLoading = false;
    this.panel = this.buildPanel();
    this.mount.appendChild(this.panel);
    wireProductPanelChrome(this.panel);
    this.panel.addEventListener("click", (ev) => this.onClick(ev));
    this.panel.addEventListener("change", (ev) => {
      const input = ev.target as HTMLSelectElement;
      if (input.dataset.field === "gather-hero") {
        this.gatherHero = Number(input.value) || null;
        this.updateGatherButtons(Date.now());
      }
    });
  }

  detach(): void {
    ++this.citiesReadVersion;
    ++this.fieldReadVersion;
    ++this.gatherRosterVersion;
    this.fieldMutation = null;
    this.panel?.remove();
  }

  toggle(): void {
    toggleCenterPanel(this.panel);
    if (!this.panel.classList.contains("hidden")) {
      if (this.panel.dataset.worldView === "fields") void this.refreshOwnedFields();
      else void this.refreshList();
    }
  }

  /** CLIENT-108/109：外部深链打开世界面板（不关闭已打开状态）。 */
  openPanel(): void {
    if (!this.panel.classList.contains("hidden")) return;
    openCenterPanel(this.panel);
    resetCenterPanelViewportScroll(this.panel);
    void this.refreshList();
  }

  getRoot(): HTMLElement {
    return this.panel;
  }

  getSelectedGrid(): { x: number; y: number } | null {
    return this.selectedGrid;
  }

  /** 军情行选中时高亮目的格；null 清除。 */
  setMarchDestHighlight(dest: { x: number; y: number } | null): void {
    if (dest != null && (!Number.isFinite(dest.x) || !Number.isFinite(dest.y))) {
      this.marchDestHighlight = null;
    } else {
      this.marchDestHighlight = dest;
    }
    this.renderList();
  }

  clearGridSelection(): void {
    if (!this.selectedGrid) return;
    this.selectedGrid = null;
    this.options?.onGridSelectionChange?.(null);
    this.renderList();
    this.renderInfoCard();
  }

  /** 小地图等外部入口同步世界选中格（不重复写入出征表单）。 */
  selectGridAt(
    x: number,
    y: number,
    opts?: { toggleOffIfSame?: boolean; source?: WorldTileGridSelectionSource },
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (
      opts?.toggleOffIfSame &&
      this.selectedGrid != null &&
      gridCellsMatch(this.selectedGrid.x, this.selectedGrid.y, x, y)
    ) {
      this.clearGridSelection();
      return;
    }
    this.selectedGrid = { x, y };
    this.options?.onGridSelectionChange?.({ x, y });
    this.renderList();
    this.renderInfoCard();
    if (shouldPulseWorldTileFocusOnSelect(opts?.source)) {
      const card = this.panel.querySelector<HTMLElement>('[data-role="world-tile-info"]');
      applyWorldTileFocusPulse(card);
    }
  }

  /** 军情列表刷新后更新各行行军计数与信息卡。 */
  refreshMarchDestCounts(): void {
    this.renderList();
    this.renderInfoCard();
  }

  /** 打开世界面板、选中格点并触发 CLIENT-170 焦点脉冲（无新 world RPC）。 */
  openAndFocusTile(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const opening = this.panel.classList.contains("hidden");
    this.selectWorldView("cities");
    if (opening) {
      openCenterPanel(this.panel);
      resetCenterPanelViewportScroll(this.panel);
      void this.refreshList();
    }
    this.selectGridAt(x, y);
    this.scheduleWorldTileFocusPulse();
  }

  openOwnedField(x: number, y: number, prepare: boolean): void {
    openCenterPanel(this.panel);
    resetCenterPanelViewportScroll(this.panel);
    this.fieldFocus = fieldKey(x, y);
    this.gatherSetup = prepare ? this.fieldFocus : null;
    ++this.gatherRosterVersion;
    this.gatherHero = this.gatherRoster = null;
    this.gatherRosterFailed = false;
    this.fieldFeedback = "";
    this.fieldReceipt = undefined;
    this.selectWorldView("fields");
    const actor = captureActor(this.gateway, this.getSession);
    const panel = this.panel;
    void this.refreshOwnedFields().then(() => {
      if (!actor() || this.panel !== panel || panel.parentNode !== this.mount ||
          panel.classList.contains("hidden") || panel.dataset.worldView !== "fields" ||
          this.fieldFocus !== fieldKey(x, y)) return;
      if (this.gatherSetup) void this.prepareGather(x, y);
      this.panel.querySelector<HTMLElement>('.world-owned-field-row[data-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
    });
  }

  private selectWorldView(view: "cities" | "fields"): void {
    this.panel.dataset.worldView = view;
    const title = this.panel.querySelector(".product-panel-header h3");
    if (title) title.textContent = view === "fields" ? "附属野地" : "世界";
    for (const tab of this.panel.querySelectorAll<HTMLButtonElement>("[data-world-tab]")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.worldTab === view));
    }
  }

  private scheduleWorldTileFocusPulse(): void {
    const card = this.panel.querySelector<HTMLElement>('[data-role="world-tile-info"]');
    if (!card) return;
    card.classList.remove(WORLD_TILE_FOCUS_PULSE_CLASS);
    void card.offsetWidth;
    card.classList.add(WORLD_TILE_FOCUS_PULSE_CLASS);
    window.setTimeout(
      () => card.classList.remove(WORLD_TILE_FOCUS_PULSE_CLASS),
      WORLD_TILE_FOCUS_PULSE_MS,
    );
  }

  private async refreshOwnedFields(): Promise<void> {
    const cityId = this.currentCityId();
    const panel = this.panel;
    const version = ++this.fieldReadVersion;
    if (!cityId || typeof this.gateway.listOwnedFields !== "function") return;
    const actor = captureActor(this.gateway, this.getSession);
    const owner = () => actor() && this.panel === panel && this.panel.parentNode === this.mount && version === this.fieldReadVersion;
    if (this.ownedFieldsOwner && !this.ownedFieldsOwner()) {
      this.ownedFields = [];
      this.fieldGathers = [];
      this.fieldRules = {};
      this.fieldReceipt = undefined;
    }
    this.ownedFieldsOwner = actor;
    this.fieldError = "";
    this.fieldLoading = this.ownedFields.length === 0;
    this.renderOwnedFields();
    try {
      const [fieldResponse, gatherResponse] = (await Promise.all([
        this.gateway.listOwnedFields(cityId),
        typeof this.gateway.listFieldGathers === "function" ? this.gateway.listFieldGathers(cityId) : { gathers: [] },
      ])) as [FieldRules & { fields?: OwnedField[] }, { gathers?: FieldGatherWire[] }];
      if (!owner()) return;
      const { fields, ...rules } = fieldResponse;
      this.fieldRules = rules;
      this.ownedFields = (fields ?? []).map(field => ({
        ...field, x: field.x ?? 0, y: field.y ?? 0, name: field.name ?? "野地",
      }));
      this.fieldGathers = (gatherResponse.gathers ?? []).filter((gather): gather is FieldGather =>
        gather.status === 1 && !!gather.gather_id).map(gather => ({ ...gather, x: gather.x ?? 0, y: gather.y ?? 0 }));
    } catch {
      if (owner()) this.fieldError = "野地列表加载失败，请刷新重试。";
    } finally {
      if (owner()) {
        this.fieldLoading = false;
        this.renderOwnedFields();
      }
    }
  }

  private renderOwnedFields(): void {
    const root = this.panel.querySelector<HTMLElement>('[data-role="field-dashboard"]')!;
    const count = this.ownedFields.length;
    const limit = this.fieldRules.field_limit;
    const summary = root.querySelector('[data-role="owned-fields-summary"]')!;
    const occupancy = count ? `附属野地 ${count} 块${limit ? ` / 上限 ${limit} 块` : ""}` :
      limit ? `尚未占领野地 · 可占领 ${limit} 块` : "尚未占领野地。";
    summary.textContent = this.fieldError || (this.fieldLoading ? "正在读取附属野地…" : occupancy);
    const capacity = root.querySelector<HTMLProgressElement>('[data-role="field-capacity"]')!;
    capacity.hidden = !limit || this.fieldLoading;
    capacity.max = limit || 1;
    capacity.value = count;
    const totals = new Map<string, number>();
    for (const field of this.ownedFields) {
      for (const bonus of field.production_bonuses ?? []) {
        totals.set(bonus.resource, (totals.get(bonus.resource) ?? 0) + bonus.percent);
      }
    }
    const bonuses = root.querySelector<HTMLElement>('[data-role="field-bonuses"]')!;
    bonuses.hidden = !totals.size;
    bonuses.innerHTML = fieldResources.flatMap(([key, name]) => {
      const value = totals.get(key);
      return value ? [`<div><dt>${name}产量</dt><dd>${signedPercent(value)}</dd></div>`] : [];
    }).join("");
    const list = root.querySelector<HTMLElement>('[data-role="owned-field-list"]')!;
    list.innerHTML = this.ownedFields.map(field => this.fieldMarkup(field)).join("");
    const detached = this.fieldGathers.filter(gather =>
      !this.ownedFields.some(field => field.x === gather.x && field.y === gather.y));
    const other = root.querySelector<HTMLElement>('[data-role="field-orphan-jobs"]')!;
    other.hidden = !detached.length;
    other.querySelector("ul")!.innerHTML = detached.map(gather =>
      `<li class="world-owned-field-row"><strong>${escapeText(gather.name ?? "野地")} · (${gather.x}, ${gather.y})</strong>
      ${this.jobMarkup(gather)}</li>`).join("");
    root.querySelector('[data-role="field-feedback"]')!.textContent = this.fieldFeedback;
    const receipt = root.querySelector<HTMLElement>('[data-role="field-receipt"]')!;
    receipt.hidden = !this.fieldReceipt;
    receipt.querySelector("ul")!.innerHTML = rewardParts(this.fieldReceipt).map(part => `<li>${escapeText(part)}</li>`).join("");
    this.updateGatherButtons(Date.now());
  }

  private fieldMarkup(field: OwnedField): string {
    const key = fieldKey(field.x, field.y);
    const selected = this.fieldFocus === key;
    const coord = `data-x="${field.x}" data-y="${field.y}"`;
    const gather = this.fieldGathers.find(job => job.x === field.x && job.y === field.y);
    const amounts = (field.production_bonuses ?? []).flatMap(bonus => {
      const name = fieldResources.find(([key]) => key === bonus.resource)?.[1];
      return name && bonus.percent ? [`${name}产量 ${signedPercent(bonus.percent)}`] : [];
    });
    const boost = amounts.length ? amounts.join(" · ") :
      field.bonus_percent ? `产量 ${signedPercent(field.bonus_percent)}` : "";
    const art = field.terrain === undefined ? undefined : this.options?.assets?.getImageForAsset(worldTileAssetId(field.terrain))?.img.src;
    const title = field.name.replace(/\sLv(\d+)$/, " · $1 级");
    return `<li class="world-owned-field-row" data-selected="${selected}" ${coord}>
      <div class="field-card-head">
        ${art ? `<img src="${escapeText(art)}" width="56" height="32" alt="">` : ""}
        <div><strong>${escapeText(title)}</strong><small>(${field.x}, ${field.y})</small></div>
        <span>${escapeText(boost)}</span>
      </div>
      ${gather ? this.jobMarkup(gather) : this.gatherSetup === key ? this.gatherPlanMarkup(coord) :
        `<button type="button" data-action="prepare-gather" ${coord}>配置采集</button>`}
      <div class="field-card-actions">
        ${this.options?.onLocateOwnedField ? `<button type="button" data-action="locate-owned-field" ${coord}>地图定位</button>` : ""}
        <button type="button" data-action="abandon-field" ${coord}>放弃野地</button>
      </div>
    </li>`;
  }

  private gatherPlanMarkup(coord: string): string {
    const available = this.gatherRoster?.filter(hero => isHeroSelectableForMarch(hero)) ?? [];
    const defaultHero = available.find(hero => hero.hero_id === this.gatherHero) ?? available[0];
    this.gatherHero = defaultHero?.hero_id ?? null;
    const options = (this.gatherRoster ?? []).map(hero => {
      const idle = isHeroSelectableForMarch(hero);
      const name = hero.template_name || heroTemplateLabel(hero.template_cfg_id);
      const label = idle ? name : `${name} · ${formatHeroStatusLabel(hero.status)}`;
      return `<option value="${hero.hero_id}" ${idle ? "" : "disabled"} ${defaultHero === hero ? "selected" : ""}>${escapeText(label)}</option>`;
    }).join("");
    const unavailable = this.gatherRosterFailed ? "将领名单读取失败" : this.gatherRoster ? "暂无空闲将领" : "正在读取将领…";
    const cost = this.fieldRules.gather_food_cost;
    const duration = this.fieldRules.gather_duration_sec;
    return `<section class="field-gather-plan" aria-label="派遣采集">
      <label>采集将领<select data-field="gather-hero" ${available.length ? "" : "disabled"}>
        ${available.length ? "" : `<option value="">${unavailable}</option>`}${options}
      </select></label>
      ${this.gatherRosterFailed ? `<button type="button" data-action="prepare-gather" ${coord}>重试</button>` : ""}
      <dl><div><dt>消耗粮食</dt><dd>${cost == null ? "—" : fieldNumber(cost)}</dd></div>
        <div><dt>预计用时</dt><dd>${duration ? formatUpgradeDurationSec(duration) : "—"}</dd></div></dl>
      <p data-role="field-gather-availability"></p>
      <div class="field-plan-actions">
        <button type="button" data-action="cancel-gather-setup">取消</button>
        <button type="button" class="art-btn-primary" data-action="start-gather" ${coord}>派遣采集</button>
      </div></section>`;
  }

  private jobMarkup(gather: FieldGather): string {
    return `<section class="field-active-job" data-field-gather="${gather.gather_id}">
      <div class="field-active-head"><strong data-role="gather-state"></strong>
        <span>${escapeText(gather.hero_name || "采集将领")}</span></div>
      <progress max="100" aria-label="野地采集进度"></progress>
      <div class="field-active-time"><span data-role="gather-time"></span><span data-role="gather-percent"></span></div>
      ${gather.reward ? `<p>预计入账 · ${escapeText(rewardParts(gather.reward).join("、"))}</p>` : ""}
      <button type="button" data-action="claim-gather" data-gather-id="${gather.gather_id}">领取奖励</button>
    </section>`;
  }

  tickGatherCountdowns(now = Date.now()): void {
    if (!this.panel || this.panel.classList.contains("hidden") || this.panel.dataset.worldView !== "fields") return;
    const second = Math.floor(now / 1000);
    if (second === this.gatherTickSecond) return;
    this.gatherTickSecond = second;
    this.updateGatherButtons(now);
  }

  private updateGatherButtons(now: number): void {
    for (const view of this.panel.querySelectorAll<HTMLElement>("[data-field-gather]")) {
      const gather = this.fieldGathers.find(job => job.gather_id === Number(view.dataset.fieldGather));
      if (!gather) continue;
      const finish = gather.finish_at_ms ?? 0, start = gather.start_at_ms ?? 0;
      const known = finish > 0;
      const ready = known && now >= finish;
      const elapsed = known && start > 0 && finish > start
        ? Math.min(100, Math.max(0, Math.floor((now - start) * 100 / (finish - start)))) : null;
      const bar = view.querySelector<HTMLProgressElement>("progress")!;
      if (ready || elapsed !== null) bar.value = ready ? 100 : elapsed!;
      else bar.removeAttribute("value");
      view.dataset.ready = String(ready);
      view.querySelector('[data-role="gather-state"]')!.textContent = ready ? "可以领取" : "采集中";
      view.querySelector('[data-role="gather-time"]')!.textContent = ready ? "采集完成" :
        known ? `剩余 ${formatUpgradeDurationSec(Math.ceil((finish - now) / 1000))}` : "等待时间同步";
      view.querySelector('[data-role="gather-percent"]')!.textContent = ready ? "100%" : elapsed === null ? "" : `${elapsed}%`;
      view.querySelector<HTMLButtonElement>('[data-action="claim-gather"]')!.disabled = !ready || !!this.fieldMutation;
    }
    const startButton = this.panel.querySelector<HTMLButtonElement>('[data-action="start-gather"]');
    if (!startButton) return;
    const food = this.getSession()?.wallet?.food;
    const cost = this.fieldRules.gather_food_cost;
    const shortage = food !== undefined && cost != null ? Math.max(0, cost - food) : 0;
    startButton.disabled = !!this.fieldMutation || !this.gatherHero || shortage > 0;
    this.panel.querySelector('[data-role="field-gather-availability"]')!.textContent =
      shortage ? `还差 ${fieldNumber(shortage)} 粮食` : "";
  }

  private async prepareGather(x: number, y: number): Promise<void> {
    const key = fieldKey(x, y);
    if (!this.ownedFields.some(field => fieldKey(field.x, field.y) === key)) return;
    if (this.fieldGathers.some(job => job.x === x && job.y === y)) {
      this.gatherSetup = null;
      this.renderOwnedFields();
      return;
    }
    const actor = captureActor(this.gateway, this.getSession);
    const panel = this.panel;
    const version = ++this.gatherRosterVersion;
    const current = () => actor() && this.panel === panel && this.gatherSetup === key && version === this.gatherRosterVersion;
    this.gatherSetup = key;
    this.fieldFocus = key;
    this.gatherHero = null;
    this.gatherRoster = null;
    this.gatherRosterFailed = false;
    this.renderOwnedFields();
    try {
      const result = await this.gateway.listPlayerHeroes(this.getSession()?.serverId ?? 0, { pageSize: 0 }) as { heroes?: MarchHeroRow[] };
      if (current()) {
        this.gatherRoster = (result.heroes ?? []).filter(hero => (hero.hero_id ?? 0) > 0);
      }
    } catch {
      if (current()) this.gatherRosterFailed = true;
    }
    if (current()) this.renderOwnedFields();
  }

  private async mutateFields(operation: () => Promise<{
    message: string; receipt?: FieldGatherWire["reward"]; completedSetup?: string;
  }>): Promise<void> {
    if (this.fieldMutation) return;
    const transaction = {};
    const actor = captureActor(this.gateway, this.getSession);
    const panel = this.panel;
    const current = () => actor() && this.panel === panel && panel.parentNode === this.mount;
    this.fieldMutation = transaction;
    this.fieldFeedback = "";
    this.fieldReceipt = undefined;
    this.updateGatherButtons(Date.now());
    try {
      const result = await operation();
      if (!current()) return;
      this.fieldFeedback = result.message;
      this.fieldReceipt = result.receipt;
      if (result.completedSetup === this.gatherSetup) this.gatherSetup = null;
      this.options?.onOwnedFieldEconomyChanged?.();
    } catch (error) {
      if (current()) this.fieldFeedback = fieldActionError(error);
    } finally {
      if (this.fieldMutation === transaction) this.fieldMutation = null;
      if (current()) {
        await this.refreshOwnedFields();
      }
    }
  }

  private async startGather(x: number, y: number): Promise<void> {
    const cityId = this.currentCityId(), hero = this.gatherHero;
    if (!cityId || !hero || typeof this.gateway.startFieldGather !== "function") return;
    await this.mutateFields(async () => {
      await this.gateway.startFieldGather(cityId, x, y, hero);
      return { message: "已派遣将领采集", completedSetup: fieldKey(x, y) };
    });
  }

  private async claimGather(id: number): Promise<void> {
    const gather = this.fieldGathers.find(job => job.gather_id === id);
    if (!gather?.finish_at_ms || Date.now() < gather.finish_at_ms) return;
    await this.mutateFields(async () => {
      const result = await this.gateway.claimFieldGather(id) as { reward?: FieldGatherWire["reward"] };
      return { message: "奖励已入账", receipt: result.reward };
    });
  }

  private async abandonField(x: number, y: number): Promise<void> {
    const cityId = this.currentCityId();
    if (!cityId || this.fieldMutation || typeof this.gateway.abandonField !== "function") return;
    const ongoing = this.fieldGathers.some(gather => gather.x === x && gather.y === y);
    if (!window.confirm(`放弃 (${x}, ${y}) 的附属野地？产量加成会立即失效。${ongoing ? "进行中的采集仍可在采集队列领取。" : ""}`)) return;
    await this.mutateFields(async () => {
      const result = await this.gateway.abandonField(cityId, x, y) as { abandoned?: boolean };
      return { message: result.abandoned ? "已放弃野地，产量加成已更新" : "该格已不属于本城" };
    });
  }

  private buildPanel(): HTMLElement {
    const el = document.createElement("div");
    el.className = "content-panel product-chrome-panel hidden world-panel";
    el.dataset.centerPanel = "world";
    el.dataset.worldView = "cities";
    el.innerHTML = `
      ${productPanelHeaderHtml("世界")}
      <div class="world-view-switch" aria-label="世界视图" role="group">
        <button type="button" data-world-tab="cities" aria-pressed="true">城池</button>
        <button type="button" data-world-tab="fields" aria-pressed="false">附属野地</button>
      </div>
      <p class="world-panel-hint" data-role="world-hint">选择城池查看详情，或将坐标设为出征目标。</p>
      <aside class="world-tile-info ${WORLD_TILE_INFO_CARD_CLASS} hidden" data-role="world-tile-info" aria-live="polite">
        <h4>格点信息</h4>
        <p class="world-tile-info-state hidden" data-role="world-tile-info-state"></p>
        <div data-role="world-tile-info-body">
          <dl class="world-tile-info-lines" data-role="world-tile-info-lines"></dl>
          <p class="world-tile-info-hint hidden" data-role="world-tile-occupation-hint"></p>
          <p class="world-tile-info-march" data-role="world-tile-march-count"></p>
          <p class="world-tile-info-secondary ${WORLD_TILE_MARCH_SUMMARY_LINE_CLASS}" data-role="world-tile-march-secondary"></p>
          <div class="world-tile-info-actions">
            <button type="button" data-action="view-marches-at-grid">在军情中查看</button>
            <button type="button" class="hidden" data-action="view-battle-reports-at-grid">打开战报筛选</button>
          </div>
        </div>
      </aside>
      <button type="button" data-action="refresh-world">刷新城池</button>
      <div class="panel-scroll-body" data-role="world-scroll">
        <ul class="world-city-list" data-role="world-list"></ul>
        <section class="field-dashboard" data-role="field-dashboard">
          <div class="field-dashboard-overview">
            <div><strong data-role="owned-fields-summary">尚未占领野地。</strong>
              <button type="button" data-action="refresh-fields">刷新</button></div>
            <progress data-role="field-capacity" aria-label="附属野地占用数量" hidden></progress>
            <dl data-role="field-bonuses" hidden></dl>
          </div>
          <p class="field-feedback" data-role="field-feedback" role="status"></p>
          <section class="field-receipt" data-role="field-receipt" hidden><h4>领取明细</h4><ul></ul></section>
          <ul class="world-owned-field-list" data-role="owned-field-list"></ul>
          <section class="field-orphan-jobs" data-role="field-orphan-jobs" hidden><h4>待结算采集</h4><ul></ul></section>
        </section>
      </div>
    `;
    return el;
  }

  private currentCityId(): number | undefined {
    return this.getSession()?.cityId;
  }

  private renderList(): void {
    if (this.citiesOwner && !this.citiesOwner()) this.cities = [];
    const ul = this.panel.querySelector('[data-role="world-list"]');
    if (!ul) return;
    ul.innerHTML = "";
    const currentId = this.currentCityId();
    if (!this.cities.length) {
      const li = document.createElement("li");
      li.textContent = "（暂无城池，请刷新或先建城）";
      ul.appendChild(li);
      return;
    }
    const highlight = this.marchDestHighlight;
    const hasCityAtHighlight =
      highlight != null && findPlayerCityAtGrid(this.cities, highlight.x, highlight.y) != null;

    const marches = this.options?.getMarchesSnapshot?.() ?? [];

    if (highlight != null && !hasCityAtHighlight) {
      const coordLi = document.createElement("li");
      coordLi.className = WORLD_CITY_COORD_ONLY_CLASS;
      const label = document.createElement("span");
      label.className = "world-city-row-label";
      label.textContent = `格点 ${formatCityCoords(highlight.x, highlight.y)}（无玩家城池）`;
      coordLi.appendChild(label);
      this.appendMarchCountButton(coordLi, highlight.x, highlight.y, marches);
      coordLi.setAttribute("data-x", String(highlight.x));
      coordLi.setAttribute("data-y", String(highlight.y));
      coordLi.classList.add(WORLD_CITY_ROW_MARCH_DEST_CLASS);
      ul.appendChild(coordLi);
    }

    for (const city of this.cities) {
      const li = document.createElement("li");
      const id = city.city_id ?? 0;
      const label = document.createElement("span");
      label.className = "world-city-row-label";
      label.textContent = formatPlayerCityLine(city, currentId);
      li.appendChild(label);
      const cx = city.x;
      const cy = city.y;
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        this.appendMarchCountButton(li, cx!, cy!, marches);
      }
      if (id) {
        li.setAttribute("data-city-id", String(id));
        li.setAttribute("data-x", String(city.x ?? ""));
        li.setAttribute("data-y", String(city.y ?? ""));
      }
      if (isCurrentMainCity(city, currentId)) li.classList.add("current-main");
      if (
        highlight != null &&
        gridCellsMatch(city.x, city.y, highlight.x, highlight.y)
      ) {
        li.classList.add(WORLD_CITY_ROW_MARCH_DEST_CLASS);
      }
      if (
        this.selectedGrid != null &&
        gridCellsMatch(city.x, city.y, this.selectedGrid.x, this.selectedGrid.y)
      ) {
        li.classList.add(WORLD_CITY_ROW_SELECTED_CLASS);
      }
      ul.appendChild(li);
    }
    this.renderInfoCard();
  }

  private renderInfoCard(): void {
    const card = this.panel.querySelector('[data-role="world-tile-info"]');
    const stateEl = this.panel.querySelector<HTMLElement>('[data-role="world-tile-info-state"]');
    const bodyEl = this.panel.querySelector('[data-role="world-tile-info-body"]');
    const dl = this.panel.querySelector('[data-role="world-tile-info-lines"]');
    const hintEl = this.panel.querySelector('[data-role="world-tile-occupation-hint"]');
    const marchEl = this.panel.querySelector('[data-role="world-tile-march-count"]');
    const secondaryEl = this.panel.querySelector('[data-role="world-tile-march-secondary"]');
    const reportBtn = this.panel.querySelector<HTMLButtonElement>(
      '[data-action="view-battle-reports-at-grid"]',
    );
    if (
      !card ||
      !dl ||
      !marchEl ||
      !secondaryEl ||
      !hintEl ||
      !stateEl ||
      !bodyEl
    )
      return;

    if (!this.selectedGrid) {
      card.classList.add("hidden");
      stateEl.textContent = "";
      stateEl.classList.add("hidden");
      stateEl.removeAttribute("data-panel-state");
      bodyEl.classList.remove("hidden");
      dl.innerHTML = "";
      hintEl.textContent = "";
      hintEl.classList.add("hidden");
      marchEl.textContent = "";
      secondaryEl.textContent = "";
      return;
    }

    const { x, y } = this.selectedGrid;
    card.classList.remove("hidden");
    card.setAttribute("data-grid-x", String(x));
    card.setAttribute("data-grid-y", String(y));

    if (this.citiesLoading) {
      stateEl.classList.remove("hidden");
      stateEl.textContent = "格点信息加载中…";
      applyPanelStateChrome(stateEl, "loading", this.options?.assets);
      bodyEl.classList.add("hidden");
      return;
    }

    if (this.citiesLoadError) {
      stateEl.classList.remove("hidden");
      stateEl.textContent = this.citiesLoadError;
      applyPanelStateChrome(stateEl, "error", this.options?.assets);
      bodyEl.classList.add("hidden");
      return;
    }

    stateEl.textContent = "";
    stateEl.classList.add("hidden");
    stateEl.removeAttribute("data-panel-state");
    bodyEl.classList.remove("hidden");

    const marches = this.options?.getMarchesSnapshot?.() ?? [];
    const battleReports = this.options?.getBattleReportsSnapshot?.() ?? [];
    const timeWindow = readBattleReportTimeWindowFilterSession() ?? "all";
    const cityAtGrid = findPlayerCityAtGrid(this.cities, x, y);
    const summary = buildWorldInfoCardSummary({
      cell: { x, y },
      cities: this.cities,
      marches,
      options: {
        ownCityX: this.getSession()?.cityX,
        ownCityY: this.getSession()?.cityY,
        currentCityId: this.currentCityId(),
        battleReports,
        battleReportTimeWindow: timeWindow,
      },
    });
    dl.innerHTML = "";
    const addLine = (term: string, detail: string) => {
      const dt = document.createElement("dt");
      dt.textContent = term;
      const dd = document.createElement("dd");
      dd.textContent = detail;
      dl.appendChild(dt);
      dl.appendChild(dd);
    };
    addLine("坐标", summary.coordsLine.replace(/^格点 /, ""));
    if (summary.cityLine) addLine("城池", summary.cityLine);
    addLine("占领", formatWorldTileOccupationSummary(cityAtGrid, this.currentCityId()));
    if (summary.playerLine) addLine("玩家", summary.playerLine);
    if (summary.terrainLine) addLine("地形", summary.terrainLine.replace(/^资源格：/, ""));
    if (summary.manhattanLine) addLine("距离", summary.manhattanLine);
    if (summary.occupationHintLine) {
      hintEl.textContent = summary.occupationHintLine;
      hintEl.classList.remove("hidden");
    } else {
      hintEl.textContent = "";
      hintEl.classList.add("hidden");
    }
    marchEl.textContent = summary.marchCountLine;
    secondaryEl.textContent = formatWorldTileMarchSummaryLine(marches, { x, y });
    if (reportBtn) {
      if (summary.showBattleReportShortcut) {
        reportBtn.classList.remove("hidden");
        if (summary.recentBattleReportId != null) {
          reportBtn.setAttribute("data-report-id", String(summary.recentBattleReportId));
        } else {
          reportBtn.removeAttribute("data-report-id");
        }
      } else {
        reportBtn.classList.add("hidden");
        reportBtn.removeAttribute("data-report-id");
      }
    }
  }

  private async refreshList(): Promise<void> {
    void this.refreshOwnedFields();
    const actor = captureActor(this.gateway, this.getSession);
    const panel = this.panel;
    const version = ++this.citiesReadVersion;
    const current = () => actor() && this.panel === panel && panel.parentNode === this.mount &&
      version === this.citiesReadVersion;
    if (this.citiesOwner && !this.citiesOwner()) {
      this.cities = [];
      this.citiesOwner = null;
      this.renderList();
    }
    this.citiesLoading = true;
    this.citiesLoadError = null;
    this.renderInfoCard();
    this.onStatus("拉取城池列表…");
    try {
      const res = await this.gateway.listPlayerCities();
      if (!current()) return;
      this.citiesOwner = actor;
      this.cities = citiesFromListPlayerCitiesResponse(res as { cities?: PlayerCitySummary[] });
      this.citiesLoadError = null;
      this.renderList();
      this.onStatus(`世界 · ${this.cities.length} 座城池`);
    } catch (e) {
      if (!current()) return;
      this.citiesLoadError = formatPanelGatewayErrorFromUnknown("world", e);
      this.renderInfoCard();
      this.onStatus(this.citiesLoadError);
    } finally {
      if (!current()) return;
      this.citiesLoading = false;
      this.renderInfoCard();
    }
  }

  private appendMarchCountButton(
    li: HTMLElement,
    x: number,
    y: number,
    marches: MarchSummary[],
  ): void {
    const count = countMarchesAtCell(marches, x, y);
    const text = formatWorldCityMarchDestCount(count);
    if (!text) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = WORLD_CITY_ROW_MARCH_COUNT_CLASS;
    btn.setAttribute("data-action", "world-march-count");
    btn.setAttribute("data-x", String(x));
    btn.setAttribute("data-y", String(y));
    btn.textContent = text;
    li.appendChild(btn);
  }

  private onClick(ev: Event): void {
    const target = ev.target as HTMLElement;
    const button = target.closest<HTMLButtonElement>("button");
    const tab = button?.dataset.worldTab;
    if (tab === "cities" || tab === "fields") {
      this.selectWorldView(tab);
      resetCenterPanelViewportScroll(this.panel);
      if (tab === "cities") void this.refreshList();
      else void this.refreshOwnedFields();
      return;
    }
    if (button?.dataset.action === "prepare-gather") {
      void this.prepareGather(Number(button.dataset.x), Number(button.dataset.y));
      return;
    }
    if (button?.dataset.action === "cancel-gather-setup") {
      this.gatherSetup = null;
      this.renderOwnedFields();
      return;
    }
    if (button?.dataset.action === "refresh-fields") {
      void this.refreshOwnedFields();
      return;
    }
    if (button?.dataset.action === "locate-owned-field") {
      this.options?.onLocateOwnedField?.(Number(button.dataset.x), Number(button.dataset.y));
      return;
    }
    const startGatherBtn = target.closest("button[data-action='start-gather']") as HTMLButtonElement | null;
    if (startGatherBtn) {
      const x = Number(startGatherBtn.dataset.x);
      const y = Number(startGatherBtn.dataset.y);
      if (Number.isFinite(x) && Number.isFinite(y)) void this.startGather(x, y);
      return;
    }
    const claimGatherBtn = target.closest("button[data-action='claim-gather']") as HTMLButtonElement | null;
    if (claimGatherBtn) {
      const gatherId = Number(claimGatherBtn.dataset.gatherId);
      if (Number.isFinite(gatherId)) void this.claimGather(gatherId);
      return;
    }
    const abandonBtn = target.closest("button[data-action='abandon-field']") as HTMLButtonElement | null;
    if (abandonBtn) {
      const x = Number(abandonBtn.dataset.x);
      const y = Number(abandonBtn.dataset.y);
      if (Number.isFinite(x) && Number.isFinite(y)) void this.abandonField(x, y);
      return;
    }
    const infoCard = target.closest('[data-role="world-tile-info"]');
    if (
      infoCard &&
      !target.closest("button") &&
      this.selectedGrid &&
      !this.panel.classList.contains("hidden")
    ) {
      this.options?.onCenterMinimapAtGrid?.({ ...this.selectedGrid });
    }
    const viewIntelBtn = target.closest("button[data-action='view-marches-at-grid']");
    if (viewIntelBtn) {
      if (!this.selectedGrid) return;
      this.options?.onViewMarchesAtGrid?.({ ...this.selectedGrid });
      return;
    }
    const viewReportBtn = target.closest("button[data-action='view-battle-reports-at-grid']");
    if (viewReportBtn) {
      if (!this.selectedGrid) return;
      const hint = Number(viewReportBtn.getAttribute("data-report-id"));
      this.options?.onViewBattleReportsAtGrid?.(
        { ...this.selectedGrid },
        Number.isFinite(hint) && hint > 0 ? hint : undefined,
      );
      return;
    }
    const marchCountBtn = target.closest("button[data-action='world-march-count']");
    if (marchCountBtn) {
      ev.stopPropagation();
      const x = Number(marchCountBtn.getAttribute("data-x"));
      const y = Number(marchCountBtn.getAttribute("data-y"));
      if (Number.isFinite(x) && Number.isFinite(y)) {
        this.options?.onMarchCountClick?.({ x, y });
      }
      return;
    }
    const action = target.closest("button")?.getAttribute("data-action");
    if (action === "refresh-world") {
      void this.refreshList();
      return;
    }
    const row = target.closest("li[data-x][data-y]");
    if (!row) return;
    const x = Number(row.getAttribute("data-x"));
    const y = Number(row.getAttribute("data-y"));
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.onStatus("该城池无有效坐标");
      return;
    }
    if (this.selectedGrid != null && gridCellsMatch(this.selectedGrid.x, this.selectedGrid.y, x, y)) {
      this.clearGridSelection();
      return;
    }
    this.selectGridAt(x, y);

    const filled = applyMarchTargetAndRemember(this.marchTarget.marchFormRoot, x, y, {
      source: "world_city",
    });
    if (filled) {
      this.marchTarget.onFilled?.(x, y);
      this.onStatus(marchTargetStatusMessage("world_city", x, y));
    } else {
      this.onStatus(`坐标 (${x},${y})（出征表单未就绪，仅展示）`);
    }
  }
}

type FieldRules = {
  field_limit?: number;
  gather_food_cost?: number;
  gather_duration_sec?: number;
};

type OwnedField = {
  x: number;
  y: number;
  name: string;
  terrain?: number;
  bonus_percent?: number;
  production_bonuses?: { resource: string; percent: number }[];
};

type FieldGatherWire = {
  gather_id?: number;
  x?: number;
  y?: number;
  name?: string;
  status?: number;
  start_at_ms?: number;
  finish_at_ms?: number;
  hero_name?: string;
  reward?: { food?: number; wood?: number; stone?: number; iron?: number; gold?: number;
    items?: { item_cfg_id?: number; count?: number }[] };
};

type FieldGather = FieldGatherWire & { gather_id: number; x: number; y: number };

const fieldResources = [["food", "粮食"], ["wood", "木材"], ["stone", "石料"], ["iron", "铁矿"], ["gold", "黄金"]] as const;
const fieldNumber = (amount: number) => amount.toLocaleString("zh-CN");

const fieldActionErrorHints = new Map([
  ["city not found", "所属城池已不可用。"],
  ["no idle hero", "当前没有空闲将领。"],
  ["hero not idle", "这名将领正在执行任务，请更换或稍后再试。"],
  ["insufficient food", "粮食不足，无法派遣。"],
  ["field not owned by city", "这块野地已不属于本城。"],
  ["field or hero already gathering", "这块野地或所选将领已有采集任务。"],
  ["gather not found", "这次采集已不可用，请刷新列表。"],
  ["gather still running", "采集还在进行，请等倒计时结束。"],
  ["gather already claimed", "这次采集的奖励已领取。"],
]);

function fieldActionError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim().toLowerCase() : "";
  return fieldActionErrorHints.get(message) ?? "操作失败，请刷新后重试。";
}
const signedPercent = (amount: number) => amount.toLocaleString("zh-CN", { signDisplay: "always" }) + "%";
const fieldKey = (x: number, y: number) => x + ":" + y;

function escapeText(value: string): string {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML.replaceAll('"', "&quot;");
}

function rewardParts(reward: FieldGatherWire["reward"]): string[] {
  if (!reward) return [];
  const resources = fieldResources.flatMap(([key, name]) => {
    const value = reward[key] ?? 0;
    return value > 0 ? [name + " +" + fieldNumber(value)] : [];
  });
  const items = (reward.items ?? []).flatMap(item => item.count && item.count > 0
    ? [itemLabel(item.item_cfg_id, "宝物") + " ×" + fieldNumber(item.count)] : []);
  return [...resources, ...items];
}
