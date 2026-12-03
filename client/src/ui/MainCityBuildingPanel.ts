import { buildingNamesUnlockedAtHallLevel } from "@/net/buildingUpgradeCatalog";
import { openCenterPanel } from "@/ui/centerPanelForeground";
import type { CityBuilding, CityTroopStack, MainCitySession, ResourceWallet } from "@/net/bootstrapSession";
import { unitLabel } from "@/net/militaryFormat";
import {
  buildSubmitButtonDisabled,
  buildSubmitButtonLabel,
  type BuildSubmitState,
} from "@/net/buildSubmitFeedback";
import { buildingBySlot, formatUpgradeRemaining } from "@/net/hudFormat";
import { formatBuildUpgradeCostLine } from "@/net/buildUpgradeCostLine";
import { formatUpgradeDurationSec, previewUpgradeCost } from "@/net/previewUpgradeCost";
import { buildUpgradePrerequisiteHint } from "@/net/buildUpgradePrerequisite";
import {
  applyPanelStateChrome,
  PANEL_STATE_CHROME_CLASS,
  PANEL_STATE_LOADING_MESSAGE,
} from "@/engine/panelStateChrome";
import { createCenterPanelFocusTrap, type CenterPanelFocusTrap } from "@/ui/centerPanelFocusTrap";
import { resetCenterPanelViewportScroll } from "@/ui/contentPanelScroll";
import { wireProductPanelChrome } from "@/ui/panelChromeHeader";
import { technics as technicCatalog } from "../../../spec/data/generated/cfg_technic.json";

const TECHNIC_BONUS_LABELS: Record<string, string> = {
  food_pct: "粮食产量", wood_pct: "木材产量", stone_pct: "石料产量", iron_pct: "铁锭产量",
  storage_pct: "仓储容量", build_speed_pct: "建造速度", march_speed_pct: "行军速度",
  attack_pct: "攻击", defense_pct: "防御", heal_pct: "治疗", recruit_speed_pct: "募兵速度",
  command_add: "统率", tax_pct: "税收", morale_add: "民心", scout_pct: "侦察", research_speed_pct: "研究速度",
};

export type MainCityBuildingPanelReskin = (root: HTMLElement) => void;

export type TechnicRow = {
  tid?: number;
  name?: string;
  category?: string;
  level?: number;
  max_level?: number;
  academy_level?: number;
  can_research?: boolean;
  reason?: string;
  next_cost?: { food?: number; wood?: number; stone?: number; iron?: number };
  next_time_sec?: number;
};

export type ResearchJobView = { tid?: number; target?: number; started_at_ms?: number; finish_at_ms?: number };

export type CityOfficeRow = {
  office?: number;
  hero_id?: number;
  name?: string;
  level?: number;
  loyalty?: number;
  salary?: number;
  production_pct?: number;
  build_pct?: number;
  research_pct?: number;
  defense_pct?: number;
  attack_pct?: number;
};

export type OfficeHeroOption = { hero_id?: number; name?: string; level?: number; status?: number };
export type WallDefenseRow = { defense_type?: number; name?: string; count?: number; space?: number; cost?: ResourceWallet };
export type WallView = {
  defenses?: WallDefenseRow[]; wall_area?: number; area_used?: number; wallet?: ResourceWallet;
  wounded_troops?: CityTroopStack[]; heal_gold_per_unit?: number;
};
type WallPane = "defenses" | "recovery" | "expand";
export type WallAction = "build-defense" | "heal-wounded";
export type MarketOfferRow = {
  offer_id?: number; seller_city_id?: number; seller_name?: string; resource_type?: number;
  amount?: number; price_milli?: number; gold_total?: number; distance?: number;
  deliver_seconds?: number; own?: boolean;
  range_hours?: number;
};
export type MarketDeliveryRow = {
  offer_id?: number; seller_city_id?: number; resource_type?: number;
  amount?: number; gold_total?: number; deliver_at_ms?: number;
  started_at_ms?: number;
};
export type MarketResourceQuote = {
  resource_type?: number; merchant_price_milli?: number; min_offer_price_milli?: number; max_offer_price_milli?: number;
};
export type MarketView = {
  market_level?: number; listing_capacity?: number; caravan_capacity?: number;
  max_listing_amount?: number; gold?: number; offers?: MarketOfferRow[];
  own_offers?: MarketOfferRow[]; deliveries?: MarketDeliveryRow[];
  resource_prices_milli?: number[]; resource_quotes?: MarketResourceQuote[];
  wallet?: ResourceWallet; merchant_gold_limit?: number;
};
type MarketPane = "merchant" | "offers" | "own" | "deliveries" | "expand";
const RESOURCE_NAMES = [["food", "粮食"], ["wood", "木材"], ["stone", "石料"], ["iron", "铁锭"]] as const;
const MARKET_RESOURCE_OPTIONS = RESOURCE_NAMES.map(([, name], id) => `<option value="${id}">${name}</option>`).join("");
const MARKET_RANGE_OPTIONS = [1, 4, 12, 24].map(hours => `<option value="${hours}">${hours} 小时</option>`).join("");
export type TacticPresetRow = { unit_cfg_id?: number; troop_type?: number; target_type?: number; hold?: boolean };
export type ScoutReportRow = { report_id?: number; x?: number; y?: number; tier?: number; target_name?: string; detail?: string; created_at_ms?: number };
export type BeaconWarningRow = { warning_id?: number; x?: number; y?: number; purpose?: number; arrive_at_ms?: number; beacon_level?: number; attacker_player_id?: number; attacker_troops?: number };
export type AchievementRow = { achievement_id?: number; code?: string; name?: string; description?: string; category?: number; threshold?: number | string; progress?: number | string; claimed?: boolean; can_claim?: boolean; reward_gold?: number | string; reward_prestige?: number | string };
export type ArenaOpponentRow = { opponent_id?: number; name?: string; troop_cap?: number; defender_total?: number; defender_hero?: string; reward_gold?: number | string; reward_prestige?: number | string; reward_item_cfg_id?: number; reward_item_count?: number };
const CAMPAIGN_UNITS: Array<[number, string]> = [
  [1, "步兵"], [2, "骑兵"], [3, "弓兵"], [4, "器械"], [5, "民夫"], [6, "义兵"],
  [7, "斥候"], [8, "长枪兵"], [9, "刀盾兵"], [10, "长弓手"], [11, "轻骑"], [12, "铁骑"],
  [13, "西凉铁骑"], [14, "虎豹骑"], [15, "青州兵"], [16, "南蛮象兵"], [17, "藤甲兵"], [18, "突骑兵"],
];

export type CampaignUnitStack = { unit_cfg_id: number; count: number };
export type CampaignStageRow = { stage_id?: number; code?: string; name?: string; chapter?: number; stage_order?: number; troop_cap?: number; unlocked?: boolean; cleared?: boolean; stars?: number; defender_total?: number; defender_hero?: string; reward_gold?: number | string; reward_prestige?: number | string };
export type SpecialCityRow = { city_cfg_id?: number; city_type?: number; name?: string; x?: number; y?: number; owner_guild_id?: number; owner_guild_name?: string; garrison?: number; wall_level?: number; hero_name?: string; hero_level?: number; unit_cfg_id?: number; unit_name?: string; next_recover_at_ms?: number | string; min_phase?: number; locked?: boolean; lock_reason?: string };
export type GuildRelationRow = { guild_id?: number; target_guild_id?: number; state?: number; effective_at_ms?: number; pending?: boolean };
export type GuildGarrisonRow = { city_id?: number; player_id?: number; unit_cfg_id?: number; count?: number };
export type RankView = {
  prestige?: number; rank_level?: number; city_cap?: number;
  next_prestige?: number; next_cap?: number;
};
export type HistoricalHeroRow = {
  npc_cfg_id?: number; template_cfg_id?: number; display_name?: string; level?: number;
  force?: number; intel?: number; politics?: number; command?: number;
  x?: number; y?: number; state?: number; owner_player_id?: number; city_id?: number;
  friend?: number; discovered?: boolean;
};
export type EquipmentRow = {
  equipment_id?: number; cfg_id?: number; slot_type?: number; tier?: number; name?: string;
  enhance_level?: number; max_enhance?: number; gems?: number[]; speed_pct?: number;
  equipped?: boolean; hero_id?: number;
  attrs?: { force?: number; intel?: number; politics?: number; command?: number };
};
export type StorehouseView = {
  level?: number; capacity_bonus?: number; protection_percent?: number;
  protected_amount?: ResourceWallet; wallet?: ResourceWallet; capacity_per_resource?: number;
};

export class MainCityBuildingPanel {
  private panel!: HTMLElement;
  private selectedSlotKey: string | null = null;
  private technics: TechnicRow[] = [];
  private researchJob: ResearchJobView | null = null;
  private technicPhase: "idle" | "loading" | "submitting" = "idle";
  private selectedTechnicId = 0;
  private selectedAcademyView: "research" | "expand" = "expand";
  private visibleTechnicRows = new Map<number, HTMLButtonElement>();
  private offices: CityOfficeRow[] = [];
  private officeHeroes: OfficeHeroOption[] = [];
  private wall: WallView | null = null;
  private renderedWall: WallView | null = null;
  private wallPane: WallPane = "expand";
  private wallBusy = false;
  private defenseType = 0;
  private woundedUnit = 0;
  private market: MarketView | null = null;
  private marketPane: MarketPane = "expand";
  private merchantDirection: "buy" | "sell" = "buy";
  private marketBusy = false;
  private nextDeliveryRefresh = 0;
  private lastMarketLists?: { view: MarketView | null; filter: string; busy: boolean };
  private storehouse: StorehouseView | null = null;
  private warehousePane: "stock" | "expand" = "expand";
  private tactics: TacticPresetRow[] = [];
  private equipmentHeroId = 0;
  private equipped: EquipmentRow[] = [];
  private inventory: EquipmentRow[] = [];
  private blacksmithLevel = 0;
  private stableLevel = 0;
  private historical: HistoricalHeroRow[] = [];
  private rank: RankView | null = null;
  private scoutReports: ScoutReportRow[] = [];
  private beaconWarnings: BeaconWarningRow[] = [];
  private guildRelations: GuildRelationRow[] = [];
  private specialCities: SpecialCityRow[] = [];
  private campaignStages: CampaignStageRow[] = [];
  private arenaOpponents: ArenaOpponentRow[] = [];
  private achievements: AchievementRow[] = [];
  private worldProgress: { phase?: number; name?: string; next?: string; unlock?: string; owned_cities?: number | string; campaign_clears?: number | string; reward_gold?: number | string; reward_prestige?: number | string; reward_item_cfg_id?: number; reward_item_count?: number; can_claim?: boolean; claimed?: boolean } = {};
  private unlockedUnits: number[] = [];
  private guildGarrison: GuildGarrisonRow[] = [];
  private focusTrap: CenterPanelFocusTrap | null = null;

  constructor(
    private readonly mount: HTMLElement,
    private readonly slotLabels: Record<string, string>,
    private readonly getSession: () => MainCitySession | null,
    private readonly onUpgrade: (slotKey: string, buildingCfgId: number) => void,
    private readonly getSubmitState: () => BuildSubmitState,
    private readonly reskin?: MainCityBuildingPanelReskin,
    private readonly defaultDismissTrigger?: () => HTMLElement | null,
    private readonly onDemolish?: (slotKey: string) => void,
    private readonly onResearchTechnic?: (tid: number) => void,
    private readonly onOfficeAction?: (action: string, office: number, heroId: number) => void,
    private readonly onWallAction?: (action: WallAction, typeId: number, count: number) => void,
    private readonly onMarketAction?: (action: string, resourceType: number, amount: number, priceMilli: number, hours: number, offerId: number) => void,
    private readonly onTacticAction?: (unitCfgId: number, targetType: number, hold: boolean) => void,
    private readonly onRunDrill?: () => void,
    private readonly onEquipmentAction?: (action: string, slotType: number, tier: number, equipmentId: number, gemCfgId: number) => void,
    private readonly onHistoricalAction?: (action: string, npcCfgId: number) => void,
    private readonly onTrickAction?: (trickType: number, targetMarchId: number) => void,
    private readonly onRankAction?: (action: "promote" | "found" | "transfer" | "truce", name: string, x: number, y: number) => void,
    private readonly onDiplomacyAction?: (action: string, guildId: number, targetGuildId: number, cityId: number, unit: number, count: number, fromCityId: number) => void,
    private readonly onSpecialAction?: (action: string, unit: number, count: number) => void,
    private readonly onCampaignAction?: (action: string, stageId: number, attacker: CampaignUnitStack[]) => void,
    private readonly onArenaAction?: (action: string, opponentId: number, unit: number, count: number) => void,
    private readonly onAchievementAction?: (achievementId: number) => void,
    private readonly onPhaseClaim?: () => void,
    private readonly equipmentIcon?: (cfgId?: number) => string | undefined,
    private readonly defenseIcon?: (defenseType?: number) => string | undefined,
  ) {}

  attach(): void {
    this.panel = document.createElement("div");
    this.lastMarketLists = undefined;
    this.panel.className = "building-panel product-building-panel hidden";
    this.panel.dataset.centerPanel = "building";
    this.panel.innerHTML = `
      <div class="product-panel-header">
        <h3 data-role="build-title">建造</h3>
        <div class="product-panel-header-actions">
          <button type="button" class="product-panel-close" data-action="close-panel" aria-label="关闭建筑面板">×</button>
        </div>
      </div>
      <div class="academy-view-switch" data-role="academy-view-switch" aria-label="书院功能" role="group" hidden>
        <button type="button" data-academy-tab="research">科技研究</button>
        <button type="button" data-academy-tab="expand">扩建书院</button>
      </div>
      <div class="market-view-switch" data-role="market-view-switch" aria-label="市场功能" role="group" hidden>
        <button type="button" data-market-tab="merchant">商人</button>
        <button type="button" data-market-tab="offers">挂单</button>
        <button type="button" data-market-tab="own">我的</button>
        <button type="button" data-market-tab="deliveries">商队</button>
        <button type="button" data-market-tab="expand">扩建</button>
      </div>
      <div class="market-view-switch" data-role="warehouse-view-switch" aria-label="仓库功能" role="group" hidden>
        <button type="button" data-warehouse-tab="stock">库存与保护</button>
        <button type="button" data-warehouse-tab="expand">扩建仓库</button>
      </div>
      <div class="wall-view-switch" data-role="wall-view-switch" aria-label="城墙功能" role="group" hidden>
        <button type="button" data-wall-tab="defenses">布防</button>
        <button type="button" data-wall-tab="recovery">伤兵</button>
        <button type="button" data-wall-tab="expand">扩建城墙</button>
      </div>
      <div class="panel-scroll-body" data-role="building-scroll">
        <div class="building-detail-card">
          <div class="building-detail-head">
            <div class="building-detail-icon" data-role="build-icon" aria-hidden="true">城</div>
            <div class="building-detail-meta">
              <h4 data-role="build-level">未建造</h4>
              <p data-role="build-desc">点选槽位查看功能与升级条件。</p>
            </div>
          </div>
          <dl class="building-upgrade-compare" data-role="build-compare"></dl>
          <p class="building-upgrade-unlock" data-role="build-unlock" hidden></p>
          <p class="building-upgrade-preview" data-role="build-preview"></p>
          <div class="building-prerequisite-row hidden" data-role="build-prerequisite-row">
            <span data-role="build-prerequisite" id="build-prerequisite" role="status"></span>
            <button type="button" class="product-btn-ghost hidden" data-action="jump-prerequisite-hall">前往官府</button>
          </div>
          <p class="build-form-error hidden" data-role="build-form-error" role="alert"></p>
          <div class="building-panel-actions">
            <button type="button" class="art-btn-primary" data-action="open-barracks-recruit" hidden>募兵</button>
            <button type="button" class="art-btn-primary art-btn-primary-full" data-action="confirm-upgrade" aria-describedby="build-prerequisite" disabled>
              确认升级
            </button>
            <button type="button" class="product-btn-danger-ghost build-demolish hidden" data-action="demolish-building">
              降级/拆除（返还 25%）
            </button>
          </div>
        </div>
        <div class="wall-section" data-role="wall-defenses" hidden>
          <div class="wall-heading">
            <h4 data-role="wall-heading"></h4>
            <button type="button" data-action="refresh-wall">刷新</button>
          </div>
          <p class="wall-feedback" data-role="wall-feedback" role="status"></p>
          <section class="wall-pane" data-wall-pane="defenses" hidden>
            <div class="wall-capacity">
              <div><strong data-role="wall-status"></strong><span data-role="wall-free"></span></div>
              <progress data-role="wall-capacity" aria-label="城防容量占用"></progress>
            </div>
            <div class="wall-options" data-role="wall-build-options" role="group" aria-label="城防工事"></div>
            <div class="wall-draft" data-role="wall-build-form" hidden>
              <h4 data-role="wall-defense-title"></h4>
              <div class="wall-quantity">
                <label>建造数量 <input type="number" min="1" step="1" value="1" data-field="wall-build-count"></label>
                <button type="button" data-wall-max="defenses" disabled>最大</button>
              </div>
              <dl class="wall-costs">${RESOURCE_NAMES.map(([key, name]) => `<div data-wall-cost="${key}"><dt>${name}</dt><dd></dd></div>`).join("")}</dl>
              <p class="wall-draft-summary" data-role="wall-build-space"></p>
              <p class="wall-problem" data-role="wall-build-problem" aria-live="polite"></p>
              <button type="button" class="art-btn-primary" data-action="build-defense" disabled>建造工事</button>
            </div>
          </section>
          <section class="wall-pane" data-wall-pane="recovery" hidden>
            <div class="wall-capacity wall-recovery-overview">
              <div><strong data-role="wounded-status"></strong><span data-role="wounded-gold"></span></div>
            </div>
            <div class="wall-options" data-role="wounded-options" role="group" aria-label="有伤兵的兵种"></div>
            <div class="wall-draft" data-role="wall-heal-form" hidden>
              <h4 data-role="wall-heal-title"></h4>
              <div class="wall-health"><span data-role="wall-heal-ready"></span><progress data-role="wall-heal-meter" aria-label="该兵种的伤兵比例"></progress></div>
              <div class="wall-quantity">
                <label>治疗人数 <input type="number" min="1" step="1" value="1" data-field="wall-heal-count"></label>
                <button type="button" data-wall-max="recovery" disabled>最大</button>
              </div>
              <p class="wall-draft-summary" data-role="wall-heal-quote"></p>
              <p class="wall-problem" data-role="wall-heal-problem" aria-live="polite"></p>
              <button type="button" class="art-btn-primary" data-action="heal-wounded" disabled>治疗伤兵</button>
            </div>
          </section>
        </div>
        <div class="market-section hidden" data-role="market">
          <div class="market-overview">
            <strong data-role="market-status"></strong><button type="button" data-action="refresh-market">刷新</button>
            <div><span data-role="market-listing-count"></span><progress data-role="market-listing-capacity" aria-label="挂单占用"></progress></div>
            <div><span data-role="market-caravan-count"></span><progress data-role="market-caravan-capacity" aria-label="商队占用"></progress></div>
          </div>
          <p class="market-feedback" data-role="market-feedback" role="status"></p>
          <section class="market-card" data-market-pane="merchant" hidden>
            <div class="market-directions" role="group" aria-label="商人交易方向">
              <button type="button" data-merchant-mode="buy">买入</button>
              <button type="button" data-merchant-mode="sell">卖出</button>
            </div>
            <div class="market-fields">
              <label>资源<select data-field="market-resource">${MARKET_RESOURCE_OPTIONS}</select></label>
              <label>数量<input type="number" min="1" step="1" value="100" data-field="market-amount"></label>
            </div>
            <dl class="market-values">
              <div><dt>单价</dt><dd data-role="merchant-unit-price"></dd></div>
              <div><dt>当前库存</dt><dd data-role="merchant-stock"></dd></div>
              <div><dt data-role="merchant-total-label"></dt><dd data-role="merchant-total"></dd></div>
            </dl>
            <p data-role="merchant-problem"></p>
            <button type="button" class="art-btn-primary" data-action="buy-merchant">确认买入</button>
            <button type="button" class="art-btn-primary" data-action="sell-merchant" hidden>确认卖出</button>
          </section>
          <section class="market-card" data-market-pane="offers" hidden>
            <label>筛选资源<select data-field="offer-filter"><option value="">全部资源</option>${MARKET_RESOURCE_OPTIONS}</select></label>
            <div class="market-rows" data-role="market-offers"></div>
          </section>
          <section class="market-card" data-market-pane="own" hidden>
            <div class="market-rows" data-role="market-own"></div>
            <h4>发布挂单</h4>
            <div class="market-fields">
              <label>资源<select data-field="offer-resource">${MARKET_RESOURCE_OPTIONS}</select></label>
              <label>出售数量<input type="number" min="1" step="1" value="100" data-field="offer-amount"></label>
              <label>单价（黄金 / 单位）<input type="number" min="0.001" step="0.001" data-field="offer-price"></label>
              <label>可见运距<select data-field="offer-hours">${MARKET_RANGE_OPTIONS}</select></label>
            </div>
            <dl class="market-values">
              <div><dt>允许单价</dt><dd data-role="offer-price-range"></dd></div>
              <div><dt>预计成交所得</dt><dd data-role="offer-proceeds"></dd></div>
            </dl>
            <p data-role="offer-problem"></p>
            <button type="button" class="art-btn-primary" data-action="create-offer">发布挂单</button>
          </section>
          <section class="market-card" data-market-pane="deliveries" hidden>
            <div class="market-rows" data-role="market-deliveries"></div>
          </section>
        </div>
        <div class="drill-tactics hidden" data-role="drill-tactics">
          <button type="button" class="product-btn-ghost" data-action="open-wounded">查看与治疗伤兵</button>
          <h4>校场战术</h4>
          <p data-role="drill-status"></p>
          <label>兵种 <select data-field="tactic-troop">
            <option value="1">步兵</option><option value="2">骑兵</option>
            <option value="3">弓兵</option><option value="4">器械</option>
            <option value="5">民夫</option><option value="6">义兵</option>
            <option value="7">斥候</option><option value="8">长枪兵</option>
            <option value="9">刀盾兵</option><option value="10">长弓手</option>
            <option value="11">轻骑</option><option value="12">铁骑</option>
          </select></label>
          <label>集火目标 <select data-field="tactic-target">
            <option value="-1">默认</option><option value="0">步兵</option>
            <option value="1">骑兵</option><option value="2">弓兵</option><option value="3">器械</option>
          </select></label>
          <label><input type="checkbox" data-field="tactic-hold"> 坚守不推进</label>
          <button type="button" data-action="save-tactic">保存战术</button>
          <button type="button" data-action="run-drill">沙盘演习（100 步 vs 100 弓）</button>
          <div data-role="tactic-list"></div>
          <h4>历史战役</h4>
          <p data-role="campaign-status">借调兵力闯关，不损耗城内真实部队；首通发放图纸、宝珠与声望。</p>
          <label>关卡 <select data-field="campaign-stage"></select></label>
          <div class="campaign-formation" data-role="campaign-formation"></div>
          <button type="button" data-action="campaign-add-unit">添加兵种</button>
          <p data-role="campaign-cap"></p>
          <button type="button" data-action="fight-campaign">出征战役</button>
          <div data-role="campaign-stages"></div>
          <h4>沙场比武</h4>
          <p data-role="arena-status">每日首胜可得金币、声望与宝珠。</p>
          <label>对手 <select data-field="arena-opponent"></select></label>
          <label>兵种 <select data-field="arena-unit">
            <option value="1">步兵</option><option value="2">骑兵</option><option value="3">弓兵</option>
            <option value="11">轻骑</option><option value="12">铁骑</option>
          </select></label>
          <label>借调兵力 <input type="number" data-field="arena-count" value="3000"></label>
          <button type="button" data-action="fight-arena">切磋</button>
          <div data-role="arena-opponents"></div>
        </div>
        <div class="historical-section hidden" data-role="historical">
          <h4>历史名将传闻</h4>
          <p data-role="historical-status"></p>
          <div data-role="historical-list"></div>
        </div>
        <div class="equipment-section hidden" data-role="equipment">
          <h4>装备工坊</h4>
          <p data-role="equipment-status"></p>
          <div class="city-civic-actions" data-role="equipment-forge"></div>
          <h4>已穿戴</h4>
          <div data-role="equipment-equipped"></div>
          <h4>背包</h4>
          <div data-role="equipment-inventory"></div>
        </div>
        <div class="storehouse-section hidden" data-role="storehouse">
          <div class="storehouse-heading">
            <strong data-role="storehouse-status"></strong><button type="button" data-action="refresh-storehouse">刷新</button>
          </div>
          <p data-role="storehouse-feedback" class="market-feedback" role="status"></p>
          <dl class="market-values" data-role="storehouse-capacity" hidden>
            <div><dt>每种资源产出上限</dt><dd></dd></div><div><dt>仓库容量加成</dt><dd></dd></div>
          </dl>
          <div class="storehouse-resources" data-role="storehouse-resources"></div>
        </div>
        <div class="diplomacy-section hidden" data-role="diplomacy">
          <h4>联盟外交与驻军</h4>
          <p data-role="diplomacy-status"></p>
          <label>本盟 ID <input type="number" data-field="guild-id" value="1"></label>
          <label>目标盟 ID <input type="number" data-field="target-guild" value="2"></label>
          <div class="city-civic-actions">
            <button type="button" data-action="guild-friendly">结友好</button>
            <button type="button" data-action="guild-hostile">宣战（8 小时生效）</button>
          </div>
          <label>出发/撤回城 ID <input type="number" data-field="garrison-from" value="1"></label>
          <label>驻军城 ID（可填盟友城） <input type="number" data-field="garrison-city" value="1"></label>
          <label>兵种 ID <input type="number" data-field="garrison-unit" value="1"></label>
          <label>数量 <input type="number" data-field="garrison-count" value="1"></label>
          <button type="button" data-action="station-garrison">派遣驻军</button>
          <button type="button" data-action="withdraw-garrison">撤回驻军</button>
          <div data-role="guild-relations"></div>
          <div data-role="guild-garrison"></div>
        </div>
        <div class="beacon-section hidden" data-role="beacon">
          <h4>军情与烽火</h4>
          <p data-role="beacon-status"></p>
          <div data-role="beacon-warnings"></div>
          <h4>侦察报告</h4>
          <div data-role="scout-reports"></div>
        </div>
        <div class="rank-section hidden" data-role="rank">
          <h4>声望与爵位</h4>
          <p data-role="rank-status"></p>
          <button type="button" data-action="promote-rank">晋升爵位</button>
          <button type="button" data-action="use-truce">使用免战牌（8 小时）</button>
          <h4>平地筑城</h4>
          <label>城名 <input type="text" data-field="found-name" value="新城"></label>
          <label>坐标 X <input type="number" data-field="found-x" value="61"></label>
          <label>坐标 Y <input type="number" data-field="found-y" value="61"></label>
          <button type="button" data-action="found-city">筑城</button>
          <h4>城间调兵</h4>
          <label>目标城 ID <input type="number" data-field="transfer-city" value="2"></label>
          <label>兵种 ID <input type="number" data-field="transfer-unit" value="1"></label>
          <label>数量 <input type="number" data-field="transfer-count" value="10"></label>
          <button type="button" data-action="transfer-troops">调兵</button>
          <h4>名城国战</h4>
          <p data-role="special-status">攻占县城、郡城、州城与洛阳，可为联盟解锁地域精锐。</p>
          <div data-role="special-cities"></div>
          <button type="button" data-action="refresh-special">刷新名城</button>
          <button type="button" data-action="claim-special-tax">领取名城税赋</button>
          <label>精锐兵种
            <select data-field="special-unit">
              <option value="13">西凉铁骑</option><option value="14">虎豹骑</option>
              <option value="15">青州兵</option><option value="16">南蛮象兵</option>
              <option value="17">藤甲兵</option><option value="18">突骑兵</option>
            </select>
          </label>
          <label>数量 <input type="number" data-field="special-count" value="10"></label>
          <button type="button" data-action="recruit-special">招募精锐</button>
          <h4>世界进程与成就</h4>
          <p data-role="world-progress"></p>
          <button type="button" data-action="claim-phase-reward">领取世界阶段奖励</button>
          <div data-role="achievements"></div>
        </div>
        <div class="trick-section hidden" data-role="tricks">
          <h4>招贤馆计谋</h4>
          <p data-role="trick-status">需任命军师，消耗 1 个锦囊；千里奔袭选己方行军，八门金锁/关门打狗选敌方行军</p>
          <label>目标行军 ID <input type="number" min="1" step="1" data-field="trick-march" value="1"></label>
          <div class="city-civic-actions">
            <button type="button" data-action="cast-trick" data-trick-type="1">千里奔袭</button>
            <button type="button" data-action="cast-trick" data-trick-type="2">八门金锁</button>
            <button type="button" data-action="cast-trick" data-trick-type="3">关门打狗</button>
            <button type="button" data-action="cast-trick" data-trick-type="4">空城计</button>
          </div>
        </div>
        <div class="city-offices hidden" data-role="city-offices">
          <h4>招贤馆三职</h4>
          <p data-role="office-status"></p>
          <label>职位 <select data-field="office-kind">
            <option value="1">城守</option><option value="2">军师</option><option value="3">主将</option>
          </select></label>
          <label>将领 <select data-field="office-hero"></select></label>
          <div class="city-civic-actions">
            <button type="button" data-action="appoint-office">任命</button>
            <button type="button" data-action="clear-office">卸任</button>
            <button type="button" data-action="pay-office">发俸禄</button>
            <button type="button" data-action="reward-office">赏赐（500 金）</button>
          </div>
        </div>
        <div class="academy-technic-section hidden" data-role="academy-technics">
          <div class="academy-overview">
            <div><strong data-role="technic-status">书院空闲</strong>
              <span data-role="technic-count"></span></div>
            <button type="button" data-action="refresh-technics">刷新</button>
            <progress data-role="research-progress" aria-label="当前研究进度" max="100" hidden></progress>
            <span data-role="research-percent" hidden></span>
          </div>
          <p class="academy-feedback" data-role="technic-feedback" role="status"></p>
          <div class="academy-columns">
            <div class="academy-catalog">
              <div class="academy-filters">
                <input type="search" data-field="technic-search" aria-label="搜索科技" placeholder="搜索科技">
                <select data-field="technic-category" aria-label="科技分类">
                  <option value="">全部分类</option><option value="domestic">内政</option>
                  <option value="military">军事</option><option value="command">统御</option>
                </select>
              </div>
              <div class="academy-list" data-role="technic-list" aria-label="科技目录"></div>
              <p data-role="technic-empty" hidden>未找到科技</p>
            </div>
            <section class="academy-detail" data-role="technic-detail" hidden>
              <h4 data-role="technic-name"></h4>
              <div class="technic-level-meter">
                <progress data-role="technic-progress" aria-label="科技已研究等级"></progress>
                <span data-role="technic-level-range"></span>
              </div>
              <dl class="academy-effects" data-role="technic-effects"></dl>
              <dl class="academy-cost" data-role="technic-cost"></dl>
              <ul class="academy-requirements" data-role="technic-requirements"></ul>
              <div class="academy-commit">
                <span data-role="technic-duration"></span>
                <button type="button" class="art-btn-primary" data-action="research-technic">开始研究</button>
              </div>
            </section>
          </div>
        </div>
      </div>
    `;
    this.mount.appendChild(this.panel);
    this.panel.addEventListener("click", (ev) => this.onClick(ev));
    wireProductPanelChrome(this.panel);
    this.panel.addEventListener("input", () => this.updateCampaignFormationState());
    this.panel.addEventListener("change", () => this.updateCampaignFormationState());
    this.panel.querySelector('[data-field="technic-search"]')?.addEventListener("input", () => this.renderTechnics());
    this.panel.querySelector('[data-field="technic-category"]')?.addEventListener("change", () => this.renderTechnics());
    this.wallRole("wall-defenses").addEventListener("input", () => this.renderWallDraft());
    const market = this.panel.querySelector<HTMLElement>('[data-role="market"]')!;
    market.addEventListener("input", () => this.updateMarketDrafts());
    market.addEventListener("change", event => {
      const control = event.target as HTMLSelectElement;
      if (control.dataset.field === "offer-resource") {
        this.setDefaultOfferPrice();
      }
      if (control.dataset.field === "offer-filter") this.renderMarket();
      else this.updateMarketDrafts();
    });
    this.visibleTechnicRows.clear();
    this.resetCampaignFormation();
    this.focusTrap = createCenterPanelFocusTrap(this.panel, () => this.close());
    this.reskin?.(this.panel);
  }

  detach(): void {
    this.focusTrap?.dispose();
    this.focusTrap = null;
    this.panel?.remove();
  }

  getRoot(): HTMLElement {
    return this.panel;
  }

  isOpen(): boolean {
    return !!this.panel && !this.panel.classList.contains("hidden");
  }

  close(): void {
    this.focusTrap?.setOpen(false);
    this.panel?.classList.add("hidden");
    this.selectedSlotKey = null;
  }

  selectSlot(slotKey: string, opts?: { dismissTrigger?: HTMLElement | null; wallPane?: WallPane }): void {
    this.selectedSlotKey = slotKey.trim() || null;
    if (this.selectedSlotKey === "academy") {
      this.selectedAcademyView = (this.buildingForSlot("academy")?.level ?? 0) > 0 ? "research" : "expand";
    }
    if (this.selectedSlotKey === "market") {
      this.marketPane = (this.buildingForSlot("market")?.level ?? 0) > 0 ? "merchant" : "expand";
    }
    if (this.selectedSlotKey === "warehouse") {
      this.warehousePane = (this.buildingForSlot("warehouse")?.level ?? 0) > 0 ? "stock" : "expand";
    }
    if (this.selectedSlotKey === "wall") {
      this.wallPane = opts?.wallPane ?? ((this.buildingForSlot("wall")?.level ?? 0) > 0 ? "defenses" : "expand");
    }
    openCenterPanel(this.panel);
    resetCenterPanelViewportScroll(this.panel);
    this.render();
    resetCenterPanelViewportScroll(this.panel);
    const trigger =
      opts?.dismissTrigger ?? this.defaultDismissTrigger?.() ?? null;
    this.focusTrap?.setOpen(true, trigger);
  }

  setTechnics(techs: TechnicRow[], job: ResearchJobView | null): string {
    const previous = this.researchJob;
    this.technics = techs;
    this.researchJob = job;
    this.renderTechnics();
    const completed = !job && previous && techs.find(row => row.tid === previous.tid && (row.level ?? 0) >= (previous.target ?? 1));
    return completed ? `${completed.name ?? "科技"}已研究至 ${completed.level} 级` : "";
  }

  setTechnicState(phase: "idle" | "loading" | "submitting", message: string, error = false): void {
    this.technicPhase = phase;
    const feedback = this.panel.querySelector<HTMLElement>('[data-role="technic-feedback"]')!;
    feedback.textContent = message;
    feedback.dataset.error = String(error);
    this.renderTechnics();
  }

  setResearchJob(job: ResearchJobView): void {
    this.researchJob = job;
    this.renderTechnics();
  }

  onRefreshTechnics?: () => void;

  setCityOffices(offices: CityOfficeRow[], heroes: OfficeHeroOption[]): void {
    this.offices = offices;
    this.officeHeroes = heroes;
    this.renderOffices();
  }

  updateCityOffices(offices: CityOfficeRow[]): void {
    this.offices = offices;
    this.renderOffices();
  }

  sync(): void {
    if (!this.isOpen() || !this.selectedSlotKey) return;
    this.render();
  }

  setFormError(message: string | null): void {
    const el = this.panel?.querySelector('[data-role="build-form-error"]');
    if (!el) return;
    if (message?.trim()) {
      el.textContent = message;
      el.classList.remove("hidden");
    } else {
      el.textContent = "";
      el.classList.add("hidden");
    }
  }

  private buildingForSlot(slotKey: string): CityBuilding | undefined {
    return buildingBySlot(this.getSession()?.buildings, slotKey);
  }

  private wallet(): ResourceWallet | undefined {
    return this.getSession()?.wallet;
  }

  render(): void {
    if (!this.panel) return;
    const slotKey = this.selectedSlotKey;
    const titleEl = this.panel.querySelector('[data-role="build-title"]');
    const levelEl = this.panel.querySelector('[data-role="build-level"]');
    const previewEl = this.panel.querySelector('[data-role="build-preview"]');
    const unlockEl = this.panel.querySelector<HTMLElement>('[data-role="build-unlock"]');
    const recruit = this.panel.querySelector<HTMLButtonElement>('[data-action="open-barracks-recruit"]');
    if (unlockEl) unlockEl.hidden = true;
    const prerequisiteEl = this.panel.querySelector('[data-role="build-prerequisite"]');
    const btn = this.panel.querySelector<HTMLButtonElement>('[data-action="confirm-upgrade"]');
    const demolishBtn = this.panel.querySelector<HTMLButtonElement>('[data-action="demolish-building"]');
    if (!slotKey || !titleEl || !levelEl || !previewEl || !prerequisiteEl || !btn) return;

    const label = this.slotLabels[slotKey] ?? slotKey;
    titleEl.textContent = label;
    this.panel.dataset.buildingSlot = slotKey;
    const building = this.buildingForSlot(slotKey);
    const level = building?.level ?? 0;
    if (recruit) recruit.hidden = slotKey !== "barracks" || level < 1;
    const descEl = this.panel.querySelector('[data-role="build-desc"]');
    const iconEl = this.panel.querySelector('[data-role="build-icon"]');
    if (iconEl) iconEl.textContent = label.slice(0, 1);
    if (descEl) {
      descEl.textContent =
        slotKey === "hall" ? "提升城内建筑的等级上限，开放新的建筑。"
          : slotKey === "barracks" ? "在军营训练士卒，完工后可直接募兵。"
          : level > 0
          ? `${label}提供内政、军事或经济加成，升级可解锁更高等级效果。`
          : `此地可建造${label}，请先确认官府等级与资源是否充足。`;
    }
    const now = Date.now();
    const upgrading = (building?.upgrade_finish_at_ms ?? 0) > now;

    levelEl.textContent = level > 0 ? `当前 Lv${level}` : "未建造";
    const academy = this.panel.querySelector<HTMLElement>('[data-role="academy-technics"]');
    academy?.classList.toggle("hidden", slotKey !== "academy");
    this.syncAcademyView(slotKey === "academy");
    if (slotKey === "academy") this.renderTechnics();
    const diplomacyEl = this.panel.querySelector<HTMLElement>('[data-role="diplomacy"]');
    diplomacyEl?.classList.toggle("hidden", slotKey !== "diplomacy");
    if (slotKey === "diplomacy") this.renderDiplomacy();
    const beaconEl = this.panel.querySelector<HTMLElement>('[data-role="beacon"]');
    beaconEl?.classList.toggle("hidden", slotKey !== "beacon");
    if (slotKey === "beacon") this.renderBeacon();
    const rankEl = this.panel.querySelector<HTMLElement>('[data-role="rank"]');
    rankEl?.classList.toggle("hidden", slotKey !== "hall");
    if (slotKey === "hall") {
      this.renderRank();
      this.renderSpecialCities();
      this.renderAchievements();
    }
    const trickEl = this.panel.querySelector<HTMLElement>('[data-role="tricks"]');
    trickEl?.classList.toggle("hidden", slotKey !== "recruit_hall");
    const officesEl = this.panel.querySelector<HTMLElement>('[data-role="city-offices"]');
    officesEl?.classList.toggle("hidden", slotKey !== "recruit_hall");
    if (slotKey === "recruit_hall") this.renderOffices();
    this.syncWallPane();
    const marketEl = this.panel.querySelector<HTMLElement>('[data-role="market"]');
    marketEl?.classList.toggle("hidden", slotKey !== "market");
    this.syncMarketPane(slotKey === "market");
    if (slotKey === "market") this.renderMarket();
    const drillEl = this.panel.querySelector<HTMLElement>('[data-role="drill-tactics"]');
    drillEl?.classList.toggle("hidden", slotKey !== "drill_ground");
    if (slotKey === "drill_ground") {
      this.renderTactics();
      this.renderCampaignStages();
      this.renderArenaOpponents();
    }
    const historicalEl = this.panel.querySelector<HTMLElement>('[data-role="historical"]');
    historicalEl?.classList.toggle("hidden", slotKey !== "inn");
    if (slotKey === "inn") this.renderHistorical();
    const equipmentEl = this.panel.querySelector<HTMLElement>('[data-role="equipment"]');
    equipmentEl?.classList.toggle("hidden", slotKey !== "smithy" && slotKey !== "stable");
    if (slotKey === "smithy" || slotKey === "stable") this.renderEquipment();
    const storeEl = this.panel.querySelector<HTMLElement>('[data-role="storehouse"]');
    storeEl?.classList.toggle("hidden", slotKey !== "warehouse");
    this.syncWarehousePane(slotKey === "warehouse");
    if (slotKey === "warehouse") this.renderStorehouse();
    if (demolishBtn) {
      demolishBtn.classList.toggle("hidden", level <= 0);
      demolishBtn.disabled = upgrading || (building?.building_cfg_id === 1 && level <= 1);
      demolishBtn.textContent = level <= 1 ? "拆除（返还 25%）" : "降级（返还 25%）";
    }

    if (upgrading) {
      previewEl.textContent = "升级进行中，见「队列」面板";
      btn.disabled = true;
      this.setFormError(null);
      return;
    }

    const session = this.getSession();
    if (!session) {
      previewEl.textContent = PANEL_STATE_LOADING_MESSAGE;
      previewEl.innerHTML = "";
      applyPanelStateChrome(previewEl as HTMLElement, "loading");
      btn.disabled = true;
      this.setFormError(null);
      return;
    }

    const preview = previewUpgradeCost(slotKey, level, this.wallet());
    if (!preview) {
      previewEl.textContent = "暂无升级配置";
      previewEl.innerHTML = "";
      previewEl.classList.remove(PANEL_STATE_CHROME_CLASS);
      previewEl.removeAttribute("data-panel-state");
      btn.disabled = true;
      this.setFormError(null);
      return;
    }

    previewEl.classList.remove(PANEL_STATE_CHROME_CLASS);
    previewEl.removeAttribute("data-panel-state");
    if (slotKey === "hall" && unlockEl) {
      const unlocked = buildingNamesUnlockedAtHallLevel(preview.targetLevel);
      unlockEl.textContent = unlocked.length ? `完工后可建${unlocked.join("、")}` : "";
      unlockEl.hidden = unlocked.length === 0;
    }
    const costLine = formatBuildUpgradeCostLine(
      preview.targetLevel,
      preview.cost,
      this.wallet(),
      { timeSec: preview.timeSec },
    );
    previewEl.textContent = costLine.textLine;
    previewEl.innerHTML = costLine.htmlLine;
    const compareEl = this.panel.querySelector('[data-role="build-compare"]');
    if (compareEl) {
      compareEl.innerHTML = `<dt>当前等级</dt><dd>Lv${level}</dd><dt>升级目标</dt><dd>Lv${preview.targetLevel}</dd>`;
    }
    const prerequisite = buildUpgradePrerequisiteHint(
      preview.buildingCfgId, preview.targetLevel, session.buildings,
    );
    prerequisiteEl.textContent = prerequisite ?? "";
    const prereqRow = this.panel.querySelector('[data-role="build-prerequisite-row"]');
    const jumpHall = this.panel.querySelector<HTMLButtonElement>('[data-action="jump-prerequisite-hall"]');
    const needsHall = !!prerequisite && /官府/.test(prerequisite);
    prereqRow?.classList.toggle("hidden", !prerequisite);
    jumpHall?.classList.toggle("hidden", !needsHall);
    const submitState = this.getSubmitState();
    btn.disabled = buildSubmitButtonDisabled(submitState, preview.canAfford && !prerequisite, false);
    btn.textContent = buildSubmitButtonLabel(submitState);
    if (submitState !== "error") {
      this.setFormError(preview.insufficientHint);
    }
  }

  onRefreshWall?: () => void;

  setWall(view: WallView | null): void {
    this.wall = view;
    this.renderWall();
  }

  applyWallBuild(result: Pick<WallView, "defenses" | "wall_area" | "area_used" | "wallet">): void {
    if (!this.wall) return;
    this.setWall({ ...this.wall, ...result, wallet: { ...result.wallet, gold: this.wall.wallet?.gold } });
  }

  applyWallRecovery(unitId: number, ready: number, wounded: number, gold: number): void {
    if (!this.wall) return;
    const rows = this.wall.wounded_troops ?? [];
    this.setWall({ ...this.wall, wallet: { ...this.wall.wallet, gold }, wounded_troops: rows.map(row =>
      row.unit_cfg_id === unitId ? { unit_cfg_id: unitId, count: ready, wounded } : row) });
  }

  setWallFeedback(busy: boolean, message: string, error = false): void {
    this.wallBusy = busy;
    const feedback = this.wallRole("wall-feedback");
    feedback.textContent = message;
    feedback.dataset.error = String(error);
    this.renderWall();
  }

  private wallRole<T extends HTMLElement = HTMLElement>(role: string): T {
    return this.panel.querySelector<T>(`[data-role="${role}"]`)!;
  }

  private wallCountInput(pane: "defenses" | "recovery"): HTMLInputElement {
    const field = pane === "defenses" ? "wall-build-count" : "wall-heal-count";
    return this.panel.querySelector<HTMLInputElement>(`[data-field="${field}"]`)!;
  }

  private syncWallPane(): void {
    const active = this.selectedSlotKey === "wall";
    const switcher = this.wallRole("wall-view-switch");
    switcher.hidden = !active;
    this.wallRole("wall-defenses").hidden = !active || this.wallPane === "expand";
    if (!active) {
      delete this.panel.dataset.wallView;
      return;
    }
    this.panel.dataset.wallView = this.wallPane;
    for (const tab of switcher.querySelectorAll<HTMLButtonElement>("[data-wall-tab]")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.wallTab === this.wallPane));
    }
    for (const pane of this.panel.querySelectorAll<HTMLElement>("[data-wall-pane]")) {
      pane.hidden = pane.dataset.wallPane !== this.wallPane;
    }
    this.renderWall();
  }

  private renderWall(): void {
    if (this.selectedSlotKey !== "wall" || this.wallPane === "expand") return;
    const defenses = this.wall?.defenses ?? [];
    const injured = this.wall?.wounded_troops?.filter(row => (row.wounded ?? 0) > 0) ?? [];
    const totalWounded = injured.reduce((sum, row) => sum + (row.wounded ?? 0), 0);
    const area = this.wall?.wall_area ?? 0;
    const used = this.wall?.area_used ?? 0;
    this.wallRole("wall-heading").textContent = this.wallPane === "defenses" ? "城防工事" : "伤兵治疗";
    this.panel.querySelector<HTMLButtonElement>('[data-action="refresh-wall"]')!.disabled = this.wallBusy;
    this.wallRole("wall-status").textContent = !this.wall ? "城防容量待同步" : area > 0 ? `占用 ${used} / ${area}` : "建成城墙后可布防";
    this.wallRole("wall-free").textContent = area > 0 ? `剩余 ${Math.max(0, area - used)}` : "";
    const capacity = this.wallRole<HTMLProgressElement>("wall-capacity");
    capacity.hidden = !area;
    capacity.max = Math.max(1, area);
    capacity.value = used;
    this.wallRole("wounded-status").textContent = !this.wall ? "伤兵待同步" : totalWounded ? `伤兵 ${formatPanelNumber(totalWounded)} 人` : "当前没有伤兵";
    this.wallRole("wounded-gold").textContent = this.wall ? `黄金 ${formatPanelNumber(this.wall.wallet?.gold ?? 0)}` : "";
    if (this.renderedWall !== this.wall) {
      if (!defenses.some(row => row.defense_type === this.defenseType)) {
        this.defenseType = defenses[0]?.defense_type ?? 0;
        this.wallCountInput("defenses").value = "1";
      }
      if (!injured.some(row => row.unit_cfg_id === this.woundedUnit)) {
        this.woundedUnit = injured[0]?.unit_cfg_id ?? 0;
        this.wallCountInput("recovery").value = "1";
      }
      this.wallRole("wall-build-options").replaceChildren(...(area ? defenses : []).map(row => this.wallOption(
        "defenseType", row.defense_type ?? 0, row.name ?? "工事", `已建 ${formatPanelNumber(row.count ?? 0)}`, this.defenseIcon?.(row.defense_type),
      )));
      this.wallRole("wounded-options").replaceChildren(...injured.map(row => this.wallOption(
        "unitId", row.unit_cfg_id ?? 0, unitLabel(row.unit_cfg_id ?? 0), `${formatPanelNumber(row.wounded ?? 0)} 人受伤`,
      )));
      this.renderedWall = this.wall;
    }
    this.renderWallDraft();
  }

  private wallOption(key: "defenseType" | "unitId", id: number, name: string, detail: string, icon?: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset[key] = String(id);
    if (icon) {
      const image = document.createElement("img");
      image.src = icon;
      image.width = 30;
      image.height = 30;
      image.alt = "";
      button.append(image);
    }
    const title = document.createElement("strong");
    title.textContent = name;
    const caption = document.createElement("small");
    caption.textContent = detail;
    button.append(title, caption);
    return button;
  }

  private renderWallDraft(): void {
    if (this.wallPane === "defenses") this.renderDefenseDraft();
    if (this.wallPane === "recovery") this.renderRecoveryDraft();
  }

  private renderDefenseDraft(): void {
    const selected = this.wall?.defenses?.find(row => row.defense_type === this.defenseType);
    const free = Math.max(0, (this.wall?.wall_area ?? 0) - (this.wall?.area_used ?? 0));
    this.wallRole("wall-build-form").hidden = !selected || !this.wall?.wall_area;
    if (!selected || !this.wall?.wall_area) return;
    for (const button of this.wallRole("wall-build-options").querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.defenseType) === this.defenseType));
    }
    const count = readPositiveInteger(this.wallCountInput("defenses"));
    const space = selected.space ?? 0;
    const occupied = count * space;
    let max = space > 0 ? Math.floor(free / space) : 0;
    const missing: string[] = [];
    const wallet = this.wall.wallet;
    for (const [key, label] of RESOURCE_NAMES) {
      const cost = selected.cost?.[key] ?? 0;
      const stock = wallet?.[key] ?? 0;
      if (cost > 0) max = Math.min(max, Math.floor(stock / cost));
      const amount = count * cost;
      if (amount > stock) missing.push(`${label} ${formatPanelNumber(amount - stock)}`);
      const row = this.panel.querySelector<HTMLElement>(`[data-wall-cost="${key}"]`)!;
      row.hidden = !cost;
      row.dataset.short = String(amount > stock);
      row.querySelector("dd")!.textContent = count ? formatPanelNumber(amount) : "—";
    }
    this.wallRole("wall-defense-title").textContent = `建造${selected.name ?? "工事"}`;
    this.wallRole("wall-build-space").textContent = count && occupied <= free
      ? `占用 ${formatPanelNumber(occupied)} · 建成后剩余 ${formatPanelNumber(free - occupied)}`
      : `每座占用 ${space}`;
    const problem = !count ? "请输入大于 0 的整数。" : occupied > free ? `城防空间不足，最多还可容纳 ${Math.floor(free / Math.max(1, space))} 座。`
      : missing.length ? `还缺 ${missing.join("、")}。` : "";
    this.wallRole("wall-build-problem").textContent = problem;
    const button = this.setWallDraftActions("defenses", "build-defense", max, !!problem);
    button.textContent = count ? `建造 ${formatPanelNumber(count)} 座${selected.name ?? "工事"}` : "建造工事";
  }

  private renderRecoveryDraft(): void {
    const troop = this.wall?.wounded_troops?.find(row => row.unit_cfg_id === this.woundedUnit && (row.wounded ?? 0) > 0);
    this.wallRole("wall-heal-form").hidden = !troop;
    if (!troop) return;
    for (const button of this.wallRole("wounded-options").querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.unitId) === this.woundedUnit));
    }
    const wounded = troop.wounded ?? 0;
    const ready = troop.count ?? 0;
    const gold = this.wall?.wallet?.gold ?? 0;
    const price = this.wall?.heal_gold_per_unit ?? 0;
    const count = readPositiveInteger(this.wallCountInput("recovery"));
    const cost = price * count;
    const available = Math.min(wounded, 2_147_483_647 - ready);
    const max = price > 0 ? Math.min(available, Math.floor(gold / price)) : 0;
    this.wallRole("wall-heal-title").textContent = `治疗${unitLabel(this.woundedUnit)}`;
    this.wallRole("wall-heal-ready").textContent = `可出战 ${formatPanelNumber(ready)} 人 · 伤兵 ${formatPanelNumber(wounded)} 人`;
    const health = this.wallRole<HTMLProgressElement>("wall-heal-meter");
    health.max = ready + wounded;
    health.value = wounded;
    this.wallRole("wall-heal-quote").textContent = price > 0 ? `${price} 金 / 人${count ? ` · 应付 ${formatPanelNumber(cost)} 金` : ""}` : "价格待同步";
    const problem = !count ? "请输入大于 0 的整数。" : count > available ? `最多可治疗 ${formatPanelNumber(available)} 人。`
      : price <= 0 ? "请刷新后查看治疗价格。" : cost > gold ? `还差 ${formatPanelNumber(cost - gold)} 金。` : "";
    this.wallRole("wall-heal-problem").textContent = problem;
    const button = this.setWallDraftActions("recovery", "heal-wounded", max, !!problem);
    button.textContent = count ? `治疗 ${formatPanelNumber(count)} 人` : "治疗伤兵";
  }

  private setWallDraftActions(pane: "defenses" | "recovery", action: WallAction, max: number, invalid: boolean): HTMLButtonElement {
    const maximum = this.panel.querySelector<HTMLButtonElement>(`[data-wall-max="${pane}"]`)!;
    maximum.value = String(max);
    maximum.disabled = this.wallBusy || max < 1;
    const submit = this.panel.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
    submit.disabled = this.wallBusy || invalid || max < 1;
    return submit;
  }

  setMarket(view: MarketView | null): string {
    const initialisePrice = !this.market && !!view;
    const arrived = !!view && this.market?.deliveries?.some(delivery => (delivery.deliver_at_ms ?? 0) > 0 &&
      !view.deliveries?.some(active => active.offer_id === delivery.offer_id));
    this.market = view;
    if (initialisePrice) this.setDefaultOfferPrice();
    this.renderMarket();
    return arrived ? "商队货物已入库" : "";
  }

  updateMarketBalance(wallet?: ResourceWallet, gold?: number): void {
    if (this.market) this.setMarket({ ...this.market, wallet: wallet ?? this.market.wallet, gold: gold ?? this.market.gold });
  }

  setStorehouse(view: StorehouseView | null): void {
    this.storehouse = view;
    this.renderStorehouse();
  }

  private resourceName(resourceType: number | undefined): string {
    return ["粮食", "木材", "石料", "铁锭"][resourceType ?? 0] ?? "资源";
  }

  setTactics(rows: TacticPresetRow[]): void {
    this.tactics = rows;
    this.renderTactics();
  }

  setHistorical(rows: HistoricalHeroRow[]): void {
    this.historical = rows;
    this.renderHistorical();
  }

  private renderHistorical(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="historical"]');
    if (!section || section.classList.contains("hidden")) return;
    const status = section.querySelector<HTMLElement>('[data-role="historical-status"]');
    const list = section.querySelector<HTMLElement>('[data-role="historical-list"]');
    if (!status || !list) return;
    status.textContent = "打听传闻消耗 500 金；被俘名将可消耗 5000 金与 1 件珠宝招降";
    list.textContent = "";
    const labels = ["在野", "被俘", "归顺", "叛逃"];
    for (const row of this.historical) {
      const el = document.createElement("div");
      el.className = "market-offer-row";
      const coords = row.discovered ? `坐标(${row.x},${row.y})` : "坐标未知";
      el.textContent = `${row.display_name ?? "名将"} Lv${row.level ?? 0} · ${labels[row.state ?? 0] ?? "?"} · ${coords} `;
      if ((row.state ?? 0) === 0 && !row.discovered) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.action = "search-historical";
        b.dataset.npcCfgId = String(row.npc_cfg_id ?? 0);
        b.textContent = "打听";
        el.appendChild(b);
      }
      if ((row.state ?? 0) === 1) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.action = "persuade-historical";
        b.dataset.npcCfgId = String(row.npc_cfg_id ?? 0);
        b.textContent = "招降";
        el.appendChild(b);
      }
      list.appendChild(el);
    }
  }

  setEquipment(heroId: number, equipped: EquipmentRow[], inventory: EquipmentRow[], blacksmith: number, stable: number): void {
    this.equipmentHeroId = heroId;
    this.equipped = equipped;
    this.inventory = inventory;
    this.blacksmithLevel = blacksmith;
    this.stableLevel = stable;
    this.renderEquipment();
  }

  private campaignUnitOptions(selected: number): string {
    return CAMPAIGN_UNITS.map(([id, name]) => `<option value="${id}"${id === selected ? " selected" : ""}>${name}</option>`).join("");
  }

  private addCampaignRow(unit = 1, count = 1000): void {
    const host = this.panel?.querySelector<HTMLElement>('[data-role="campaign-formation"]');
    if (!host) return;
    const row = document.createElement("div");
    row.dataset.role = "campaign-unit-row";
    row.style.cssText = "display:flex;gap:4px;align-items:center;margin:3px 0";
    row.innerHTML = `<select data-field="campaign-unit" style="flex:1">${this.campaignUnitOptions(unit)}</select>
      <input type="number" data-field="campaign-count" min="1" value="${count}" style="width:90px">
      <button type="button" data-action="campaign-remove-unit">移除</button>`;
    host.appendChild(row);
    this.updateCampaignFormationState();
  }

  private resetCampaignFormation(): void {
    const host = this.panel?.querySelector<HTMLElement>('[data-role="campaign-formation"]');
    if (!host) return;
    host.textContent = "";
    this.addCampaignRow();
  }

  private campaignFormation(): CampaignUnitStack[] {
    const rows = this.panel?.querySelectorAll<HTMLElement>('[data-role="campaign-unit-row"]') ?? [];
    const out: CampaignUnitStack[] = [];
    for (const row of rows) {
      const unit = Number(row.querySelector<HTMLSelectElement>('[data-field="campaign-unit"]')?.value ?? 0);
      const count = Number(row.querySelector<HTMLInputElement>('[data-field="campaign-count"]')?.value ?? 0);
      if (unit > 0 && count > 0) out.push({ unit_cfg_id: unit, count });
    }
    return out;
  }

  private selectedCampaignCap(): number {
    const select = this.panel?.querySelector<HTMLSelectElement>('[data-field="campaign-stage"]');
    const stage = this.campaignStages.find((row) => String(row.stage_id ?? 0) === select?.value);
    return Number(stage?.troop_cap ?? 0);
  }

  private updateCampaignFormationState(): void {
    const hint = this.panel?.querySelector<HTMLElement>('[data-role="campaign-cap"]');
    if (!hint) return;
    const total = this.campaignFormation().reduce((sum, row) => sum + row.count, 0);
    const cap = this.selectedCampaignCap();
    const over = cap > 0 && total > cap;
    hint.textContent = `借调兵力 ${total}${cap > 0 ? ` / ${cap}` : ""}${over ? "（超出关卡上限）" : ""}`;
    hint.style.color = over ? "#c0392b" : "";
  }

  setCampaignStages(stages: CampaignStageRow[]): void {
    this.campaignStages = stages;
    this.renderCampaignStages();
  }

  private renderCampaignStages(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="drill-tactics"]');
    if (!section || section.classList.contains("hidden")) return;
    const list = section.querySelector<HTMLElement>('[data-role="campaign-stages"]');
    const select = section.querySelector<HTMLSelectElement>('[data-field="campaign-stage"]');
    const status = section.querySelector<HTMLElement>('[data-role="campaign-status"]');
    if (!list || !select || !status) return;
    const labels = ["", "黄巾之乱", "讨伐董卓", "官渡之战", "赤壁之战"];
    const selected = select.value;
    select.textContent = "";
    list.textContent = "";
    for (const stage of this.campaignStages) {
      const option = document.createElement("option");
      option.value = String(stage.stage_id ?? 0);
      option.textContent = `${stage.name ?? ""}${stage.unlocked ? "" : "（未解锁）"}`;
      option.disabled = !stage.unlocked;
      select.appendChild(option);
      const line = document.createElement("div");
      line.textContent = `${labels[stage.chapter ?? 0] ?? ""} ${stage.name ?? ""} · 守军 ${stage.defender_total ?? 0} · ${stage.unlocked ? (stage.cleared ? `已通关 ${stage.stars ?? 0} 星` : "可挑战") : "需先通关前置"} · 上限 ${stage.troop_cap ?? 0}`;
      list.appendChild(line);
    }
    const firstUnlocked = this.campaignStages.find((stage) => stage.unlocked && !stage.cleared) ?? this.campaignStages.find((stage) => stage.unlocked);
    if (firstUnlocked && !this.campaignStages.some((stage) => String(stage.stage_id) === selected)) {
      select.value = String(firstUnlocked.stage_id ?? "");
    } else if (selected) {
      select.value = selected;
    }
    const cleared = this.campaignStages.filter((stage) => stage.cleared).length;
    status.textContent = `战役 ${cleared}/${this.campaignStages.length} 通关 · 首通奖励：高阶装备图纸、宝珠匣与声望`;
    this.updateCampaignFormationState();
  }

  setAchievements(rows: AchievementRow[], world: typeof this.worldProgress): void {
    this.achievements = rows;
    this.worldProgress = world;
    this.renderAchievements();
  }

  private renderAchievements(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="rank"]');
    if (!section || section.classList.contains("hidden")) return;
    const list = section.querySelector<HTMLElement>('[data-role="achievements"]');
    const world = section.querySelector<HTMLElement>('[data-role="world-progress"]');
    if (!list || !world) return;
    const p = this.worldProgress;
    const item = p.reward_item_cfg_id ? ` · 道具 ${p.reward_item_count ?? 0}` : "";
    world.textContent = `世界阶段 ${p.phase ?? 1} · ${p.name ?? "讨平黄巾"} · ${p.unlock ?? ""} · ${p.next ?? ""} · 名城 ${p.owned_cities ?? 0} · 战役通关 ${p.campaign_clears ?? 0}` +
      (Number(p.phase ?? 1) >= 2 ? ` · 阶段奖励 金${p.reward_gold ?? 0} 声望${p.reward_prestige ?? 0}${item}${p.claimed ? " · 已领取" : ""}` : "");
    const claim = section.querySelector<HTMLButtonElement>('[data-action="claim-phase-reward"]');
    if (claim) {
      claim.classList.toggle("hidden", Number(p.phase ?? 1) < 2 || p.claimed === true);
      claim.disabled = !p.can_claim;
    }
    list.textContent = "";
    for (const row of this.achievements) {
      const line = document.createElement("div");
      const state = row.claimed ? "已领取" : row.can_claim ? "可领取" : `${row.progress ?? 0}/${row.threshold ?? 0}`;
      const text = `${row.name ?? ""} · ${row.description ?? ""} · ${state} · 金 ${row.reward_gold ?? 0} 声望 ${row.reward_prestige ?? 0}`;
      if (row.can_claim) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.action = "claim-achievement";
        btn.dataset.achievementId = String(row.achievement_id ?? 0);
        btn.textContent = `领取 ${row.name ?? ""}`;
        line.append(`${text} `, btn);
      } else {
        line.textContent = text;
      }
      list.appendChild(line);
    }
  }

  setArenaOpponents(opponents: ArenaOpponentRow[]): void {
    this.arenaOpponents = opponents;
    this.renderArenaOpponents();
  }

  private renderArenaOpponents(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="drill-tactics"]');
    if (!section || section.classList.contains("hidden")) return;
    const list = section.querySelector<HTMLElement>('[data-role="arena-opponents"]');
    const select = section.querySelector<HTMLSelectElement>('[data-field="arena-opponent"]');
    if (!list || !select) return;
    const selected = select.value;
    select.textContent = "";
    list.textContent = "";
    for (const o of this.arenaOpponents) {
      const option = document.createElement("option");
      option.value = String(o.opponent_id ?? 0);
      option.textContent = o.name ?? "";
      select.appendChild(option);
      const line = document.createElement("div");
      const item = o.reward_item_cfg_id ? ` · 宝珠 ${o.reward_item_count ?? 0}` : "";
      line.textContent = `${o.name ?? ""} · 守军 ${o.defender_total ?? 0} · 上限 ${o.troop_cap ?? 0} · 金 ${o.reward_gold ?? 0} 声望 ${o.reward_prestige ?? 0}${item}`;
      list.appendChild(line);
    }
    if (selected && this.arenaOpponents.some((o) => String(o.opponent_id) === selected)) select.value = selected;
  }

  setSpecialCities(cities: SpecialCityRow[], unlocked: number[]): void {
    this.specialCities = cities;
    this.unlockedUnits = unlocked;
    this.renderSpecialCities();
  }

  private renderSpecialCities(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="rank"]');
    const list = section?.querySelector<HTMLElement>('[data-role="special-cities"]');
    const status = section?.querySelector<HTMLElement>('[data-role="special-status"]');
    if (!list || !status || section?.classList.contains("hidden")) return;
    const labels = ["", "县城", "郡城", "州城", "都城"];
    list.textContent = "";
    for (const city of this.specialCities) {
      const line = document.createElement("div");
      const owner = city.owner_guild_id ? city.owner_guild_name || `盟#${city.owner_guild_id}` : "中立";
      const unit = city.unit_cfg_id ? ` · 精锐 ${city.unit_name || `#${city.unit_cfg_id}`}` : "";
      const lock = city.locked ? ` · 未开放（${city.lock_reason ?? `需阶段 ${city.min_phase ?? 1}`}）` : "";
      line.textContent = `${labels[city.city_type ?? 0] ?? "名城"} ${city.name ?? ""} (${city.x ?? 0},${city.y ?? 0}) · ${owner} · 守军 ${city.garrison ?? 0}${unit}${lock}`;
      list.appendChild(line);
    }
    status.textContent = `名城 ${this.specialCities.length} 座 · 已解锁精锐 ${this.unlockedUnits.join("/") || "无"}`;
  }

  setDiplomacy(relations: GuildRelationRow[], garrison: GuildGarrisonRow[]): void {
    this.guildRelations = relations;
    this.guildGarrison = garrison;
    this.renderDiplomacy();
  }

  private renderDiplomacy(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="diplomacy"]');
    if (!section || section.classList.contains("hidden")) return;
    const status = section.querySelector<HTMLElement>('[data-role="diplomacy-status"]');
    const relations = section.querySelector<HTMLElement>('[data-role="guild-relations"]');
    const garrison = section.querySelector<HTMLElement>('[data-role="guild-garrison"]');
    if (!status || !relations || !garrison) return;
    const labels = ["", "友好", "中立", "敌对"];
    status.textContent = `外交 ${this.guildRelations.length} 条 · 驻军 ${this.guildGarrison.length} 条`;
    relations.textContent = "";
    for (const r of this.guildRelations) {
      const line = document.createElement("div");
      line.textContent = `盟#${r.guild_id ?? 0} → 盟#${r.target_guild_id ?? 0} · ${labels[r.state ?? 0] ?? "?"}${r.pending ? " · 待生效" : ""}`;
      relations.appendChild(line);
    }
    garrison.textContent = "";
    for (const g of this.guildGarrison) {
      const line = document.createElement("div");
      line.textContent = `驻军 城#${g.city_id ?? 0} · 玩家#${g.player_id ?? 0} · 兵种#${g.unit_cfg_id ?? 0} ×${g.count ?? 0}`;
      garrison.appendChild(line);
    }
  }

  setIntel(warnings: BeaconWarningRow[], reports: ScoutReportRow[]): void {
    this.beaconWarnings = warnings;
    this.scoutReports = reports;
    this.renderBeacon();
  }

  private renderBeacon(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="beacon"]');
    if (!section || section.classList.contains("hidden")) return;
    const status = section.querySelector<HTMLElement>('[data-role="beacon-status"]');
    const warnings = section.querySelector<HTMLElement>('[data-role="beacon-warnings"]');
    const reports = section.querySelector<HTMLElement>('[data-role="scout-reports"]');
    if (!status || !warnings || !reports) return;
    status.textContent = `烽火预警 ${this.beaconWarnings.length} 条 · 侦察报告 ${this.scoutReports.length} 条`;
    warnings.textContent = "";
    for (const w of this.beaconWarnings) {
      const line = document.createElement("div");
      line.textContent = `敌袭：玩家#${w.attacker_player_id ?? 0} 目标(${w.x ?? 0},${w.y ?? 0})` +
        ` · 烽火 Lv${w.beacon_level ?? 0} · 兵力 ${w.attacker_troops ?? 0} · ETA ${new Date(w.arrive_at_ms ?? 0).toLocaleTimeString()}`;
      warnings.appendChild(line);
    }
    reports.textContent = "";
    for (const r of this.scoutReports) {
      const line = document.createElement("div");
      line.textContent = `侦察(${r.x ?? 0},${r.y ?? 0}) ${r.target_name ?? ""} · 情报 T${r.tier ?? 1}`;
      reports.appendChild(line);
    }
  }

  setRank(view: RankView | null): void {
    this.rank = view;
    this.renderRank();
  }

  private renderRank(): void {
    const status = this.panel?.querySelector<HTMLElement>('[data-role="rank-status"]');
    if (!status) return;
    const r = this.rank;
    if (!r) {
      status.textContent = "声望数据加载中";
      return;
    }
    status.textContent = `声望 ${r.prestige ?? 0} · 爵位 ${r.rank_level ?? 0} · 城市上限 ${r.city_cap ?? 1}` +
      ((r.next_prestige ?? 0) > 0 ? ` · 下一级需 ${r.next_prestige} 声望 / 上限 ${r.next_cap}` : " · 已满级");
  }

  setTrickResult(text: string): void {
    const status = this.panel?.querySelector<HTMLElement>('[data-role="trick-status"]');
    if (status) status.textContent = text;
  }

  setDrillResult(text: string): void {
    const status = this.panel?.querySelector<HTMLElement>('[data-role="drill-status"]');
    if (status) status.textContent = text;
  }

  private renderTactics(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="drill-tactics"]');
    if (!section || section.classList.contains("hidden")) return;
    const status = section.querySelector<HTMLElement>('[data-role="drill-status"]');
    const list = section.querySelector<HTMLElement>('[data-role="tactic-list"]');
    if (!status || !list) return;
    const unitNames = ["步兵", "骑兵", "弓兵", "器械", "民夫", "义兵", "斥候", "长枪兵", "刀盾兵", "长弓手", "轻骑", "铁骑"];
    const targetNames = ["步兵", "骑兵", "弓兵", "器械"];
    const targetName = (n: number | undefined) => (n === undefined || n < 0 ? "默认" : targetNames[n] ?? "默认");
    status.textContent = "按具体兵种设置集火目标；坚守会停止推进";
    list.textContent = "";
    for (const row of this.tactics) {
      const unit = row.unit_cfg_id ?? (row.troop_type ?? 0) + 1;
      const line = document.createElement("div");
      line.textContent = `${unitNames[unit - 1] ?? `兵种#${unit}`} → ${targetName(row.target_type)}${row.hold ? " · 坚守" : ""}`;
      list.appendChild(line);
    }
  }

  private syncMarketPane(show: boolean): void {
    this.panel.querySelector<HTMLElement>('[data-role="market-view-switch"]')!.hidden = !show;
    if (show) this.panel.dataset.marketView = this.marketPane;
    else delete this.panel.dataset.marketView;
    for (const tab of this.panel.querySelectorAll<HTMLButtonElement>("[data-market-tab]")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.marketTab === this.marketPane));
    }
    for (const pane of this.panel.querySelectorAll<HTMLElement>("[data-market-pane]")) {
      pane.hidden = pane.dataset.marketPane !== this.marketPane;
    }
  }

  onRefreshMarket?: () => void;
  onRefreshStorehouse?: () => void;

  setMarketFeedback(busy: boolean, message: string, error = false): void {
    this.marketBusy = busy;
    const feedback = this.panel.querySelector<HTMLElement>('[data-role="market-feedback"]')!;
    feedback.textContent = message;
    feedback.dataset.error = String(error);
    this.renderMarket();
  }

  setStorehouseFeedback(message: string, error = false): void {
    const feedback = this.panel.querySelector<HTMLElement>('[data-role="storehouse-feedback"]')!;
    feedback.textContent = message;
    feedback.dataset.error = String(error);
  }

  private syncWarehousePane(show: boolean): void {
    const switcher = this.panel.querySelector<HTMLElement>('[data-role="warehouse-view-switch"]')!;
    switcher.hidden = !show;
    if (show) this.panel.dataset.warehouseView = this.warehousePane;
    else delete this.panel.dataset.warehouseView;
    for (const tab of switcher.querySelectorAll<HTMLButtonElement>("[data-warehouse-tab]")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.warehouseTab === this.warehousePane));
    }
  }

  needsStorehouseRefresh(): boolean {
    if (!this.isOpen() || this.selectedSlotKey !== "warehouse" || !this.storehouse?.wallet) return false;
    const wallet = this.wallet();
    return RESOURCE_NAMES.some(([key]) => (wallet?.[key] ?? 0) !== (this.storehouse?.wallet?.[key] ?? 0)) ||
      (this.buildingForSlot("warehouse")?.level ?? 0) !== (this.storehouse.level ?? 0);
  }

  private marketInput<T extends HTMLInputElement | HTMLSelectElement>(field: string): T {
    return this.panel.querySelector<T>(`[data-field="${field}"]`)!;
  }

  private marketText(role: string, value: string): void {
    const text = this.panel.querySelector(`[data-role="${role}"]`)!;
    if (text.textContent !== value) text.textContent = value;
  }

  private marketPrice(resource: number): number {
    return this.market?.resource_quotes?.find(quote => quote.resource_type === resource)?.merchant_price_milli ??
      this.market?.resource_prices_milli?.[resource] ?? 0;
  }

  private setDefaultOfferPrice(): void {
    const resource = Number(this.marketInput("offer-resource").value);
    const price = this.marketPrice(resource);
    this.marketInput("offer-price").value = price > 0 ? String(price / 1000) : "";
  }

  private stockOf(resource: number): number {
    const key = RESOURCE_NAMES[resource]?.[0];
    if (!key) return 0;
    return this.wallet()?.[key] ?? this.market?.wallet?.[key] ?? 0;
  }

  private updateMarketDrafts(): void {
    const m = this.market;
    const canTrade = !this.marketBusy && (m?.market_level ?? 0) > 0;
    const marketLevelPending = this.marketBusy && (m?.market_level ?? 0) !== (this.buildingForSlot("market")?.level ?? 0);
    const gold = m?.gold ?? 0;
    const amount = readPositiveInteger(this.marketInput<HTMLInputElement>("market-amount"));
    const resource = Number(this.marketInput("market-resource").value);
    const stock = this.stockOf(resource);
    const price = this.marketPrice(resource);
    const isBuy = this.merchantDirection === "buy";
    const totalMilli = amount * price;
    const total = price && amount && Number.isSafeInteger(totalMilli)
      ? (isBuy ? Math.ceil(totalMilli / 1000) : Math.floor(totalMilli / 1000)) : null;
    const limit = m?.merchant_gold_limit ?? 0;
    let problem = "";
    if (marketLevelPending) problem = "";
    else if (m && !m.market_level) problem = "建成市场后可交易";
    else if (!price) problem = "正在读取报价";
    else if (!amount) problem = "请输入正整数数量";
    else if (total === null) problem = "数量超出允许范围";
    else if (total === 0) problem = "数量太少，卖出所得不足 1 金";
    else if (limit > 0 && total > limit) problem = `单笔交易上限 ${formatPanelNumber(limit)} 金`;
    else if (isBuy && total > gold) problem = `还差 ${formatPanelNumber(total - gold)} 金`;
    else if (!isBuy && amount > stock) problem = `库存还差 ${formatPanelNumber(amount - stock)}`;
    this.marketText("merchant-unit-price", price ? `${formatPanelNumber(price / 1000)} 金 / 单位` : "—");
    this.marketText("merchant-stock", m ? formatPanelNumber(stock) : "—");
    this.marketText("merchant-total-label", isBuy ? "应付黄金" : "可得黄金");
    this.marketText("merchant-total", total === null ? "—" : `${formatPanelNumber(total)} 金`);
    this.marketText("merchant-problem", problem);
    for (const mode of ["buy", "sell"] as const) {
      const choice = this.panel.querySelector<HTMLButtonElement>(`[data-merchant-mode="${mode}"]`)!;
      choice.setAttribute("aria-pressed", String(this.merchantDirection === mode));
      const submit = this.panel.querySelector<HTMLButtonElement>(`[data-action="${mode}-merchant"]`)!;
      submit.hidden = mode !== this.merchantDirection;
      submit.disabled = submit.hidden || !canTrade || !!problem;
    }

    const offerResource = Number(this.marketInput("offer-resource").value);
    const offerAmount = readPositiveInteger(this.marketInput<HTMLInputElement>("offer-amount"));
    const priceInput = this.marketInput<HTMLInputElement>("offer-price");
    const offerPrice = priceInput.value && priceInput.validity.valid ? Math.round(priceInput.valueAsNumber * 1000) : 0;
    const quote = m?.resource_quotes?.find(item => item.resource_type === offerResource);
    const minPrice = quote?.min_offer_price_milli ?? 0;
    const maxPrice = quote?.max_offer_price_milli ?? 0;
    const maxAmount = m?.max_listing_amount ?? 0;
    const offerStock = this.stockOf(offerResource);
    const capacity = m?.listing_capacity ?? 0;
    let offerProblem = "";
    if (marketLevelPending) offerProblem = "";
    else if (m && !m.market_level) offerProblem = "建成市场后可挂单";
    else if (capacity > 0 && (m?.own_offers?.length ?? 0) >= capacity) offerProblem = "挂单名额已满";
    else if (!offerAmount || !offerPrice) offerProblem = "请输入出售数量和最多三位小数的单价";
    else if (maxAmount > 0 && offerAmount > maxAmount) offerProblem = `单笔最多挂出 ${formatPanelNumber(maxAmount)} 单位`;
    else if (offerAmount > offerStock) offerProblem = `库存还差 ${formatPanelNumber(offerAmount - offerStock)}`;
    else if (minPrice > 0 && (offerPrice < minPrice || offerPrice > maxPrice)) offerProblem = "单价超出允许范围";
    this.marketText("offer-price-range", minPrice > 0 ? `${formatPanelNumber(minPrice / 1000)}–${formatPanelNumber(maxPrice / 1000)} 金` : "—");
    const offerTotal = offerAmount * offerPrice;
    this.marketText("offer-proceeds", offerAmount && offerPrice && Number.isSafeInteger(offerTotal)
      ? `${formatPanelNumber(Math.ceil(offerTotal / 1000))} 金` : "—");
    this.marketText("offer-problem", offerProblem);
    this.panel.querySelector<HTMLButtonElement>('[data-action="create-offer"]')!.disabled = !canTrade || !!offerProblem;
  }

  private renderMarket(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="market"]');
    if (!section || section.classList.contains("hidden")) return;
    const m = this.market;
    this.marketText("market-status", m ? `黄金 ${formatPanelNumber(m.gold ?? 0)}` : "市场报价待同步");
    section.querySelector<HTMLButtonElement>('[data-action="refresh-market"]')!.disabled = this.marketBusy;
    const listingCount = m?.own_offers?.length ?? 0;
    const deliveryCount = m?.deliveries?.length ?? 0;
    this.syncMarketCapacity("listing", "挂单", listingCount, m?.listing_capacity ?? 0);
    this.syncMarketCapacity("caravan", "商队", deliveryCount, m?.caravan_capacity ?? 0);
    const filter = this.marketInput("offer-filter").value;
    const previous = this.lastMarketLists;
    if (previous?.view !== m || previous.filter !== filter || previous.busy !== this.marketBusy) {
      this.lastMarketLists = { view: m, filter, busy: this.marketBusy };
      this.renderMarketLists(m, filter);
    }
    this.updateMarketDrafts();
    this.updateMarketDeliveries(Date.now(), false);
  }

  private renderMarketLists(m: MarketView | null, filter: string): void {
    const offers = (m?.offers ?? []).filter(offer => !filter || Number(filter) === offer.resource_type);
    const pending = m?.deliveries ?? [];
    this.renderMarketRows("market-offers", offers, "暂无符合条件的挂单", offer => this.marketOfferRow(offer, false));
    this.renderMarketRows("market-own", m?.own_offers ?? [], "暂无自己的挂单", offer => this.marketOfferRow(offer, true));
    this.renderMarketRows("market-deliveries", pending, "暂无在途商队", delivery => {
      const row = document.createElement("article");
      row.className = "market-delivery";
      row.dataset.deliveryId = String(delivery.offer_id ?? 0);
      row.innerHTML = '<strong></strong><span></span><progress max="100" aria-label="商队运输进度"></progress>';
      row.querySelector("strong")!.textContent = `${this.resourceName(delivery.resource_type)} ×${formatPanelNumber(delivery.amount ?? 0)}`;
      return row;
    });
  }

  private renderMarketRows<T>(role: string, rows: T[], empty: string, render: (row: T) => HTMLElement): void {
    const list = this.panel.querySelector<HTMLElement>(`[data-role="${role}"]`)!;
    const previous = list.ownerDocument.activeElement as HTMLButtonElement | null;
    if (rows.length) list.replaceChildren(...rows.map(render));
    else {
      const p = document.createElement("p");
      p.className = "market-empty";
      p.textContent = this.market ? empty : "暂无市场数据";
      list.replaceChildren(p);
    }
    if (previous?.dataset.offerId && !previous.isConnected) {
      for (const next of list.querySelectorAll("button")) {
        if (next.dataset.offerId === previous.dataset.offerId) next.focus({ preventScroll: true });
      }
    }
  }

  private marketOfferRow(offer: MarketOfferRow, own: boolean): HTMLElement {
    const row = document.createElement("article");
    row.className = "market-offer-row";
    row.innerHTML = '<div><strong></strong><small></small></div><div><b></b><button type="button"></button></div>';
    row.querySelector("strong")!.textContent = `${this.resourceName(offer.resource_type)} ×${formatPanelNumber(offer.amount ?? 0)}`;
    const price = `${formatPanelNumber((offer.price_milli ?? 0) / 1000)} 金 / 单位`;
    row.querySelector("small")!.textContent = own ?
      [price, offer.range_hours ? `可见运距 ${offer.range_hours} 小时` : ""].filter(Boolean).join(" · ") :
      `${offer.seller_name || "玩家"} · ${price} · 运输 ${formatUpgradeDurationSec(offer.deliver_seconds ?? 0)}`;
    const cost = offer.gold_total ?? 0;
    row.querySelector("b")!.textContent = `${formatPanelNumber(cost)} 金`;
    const button = row.querySelector("button")!;
    button.dataset.action = own ? "cancel-offer" : "buy-offer";
    button.dataset.offerId = String(offer.offer_id ?? 0);
    const shortage = Math.max(0, cost - (this.market?.gold ?? 0));
    const full = (this.market?.deliveries?.length ?? 0) >= (this.market?.caravan_capacity ?? 0);
    button.textContent = own ? "撤下" : shortage ? `差 ${formatPanelNumber(shortage)} 金` : full ? "商队已满" : "买入";
    button.disabled = this.marketBusy || !offer.offer_id || (!own && (!!shortage || full || !(this.market?.market_level ?? 0)));
    return row;
  }

  private syncMarketCapacity(key: string, label: string, used: number, cap: number): void {
    this.marketText(`market-${key}-count`, `${label} ${used} / ${cap}`);
    const bar = this.panel.querySelector<HTMLProgressElement>(`[data-role="market-${key}-capacity"]`)!;
    bar.hidden = cap <= 0;
    bar.max = Math.max(1, cap);
    bar.value = used;
  }

  updateMarketDeliveries(now = Date.now(), checkDue = true): boolean {
    if (!this.isOpen() || this.selectedSlotKey !== "market" || !this.market) return false;
    const deliveries = this.market.deliveries ?? [];
    let due = false;
    for (const row of this.panel.querySelectorAll<HTMLElement>("[data-delivery-id]")) {
      const delivery = deliveries.find(item => item.offer_id === Number(row.dataset.deliveryId));
      const start = delivery?.started_at_ms ?? 0;
      const finish = delivery?.deliver_at_ms ?? 0;
      const arrived = finish > 0 && now >= finish;
      due ||= arrived;
      const meter = row.querySelector("progress")!;
      const value = arrived ? 100 : start > 0 && finish > start ?
        Math.floor(Math.max(0, (now - start) * 100 / (finish - start))) : null;
      if (value === null) meter.removeAttribute("value");
      else if (meter.value !== value || !meter.hasAttribute("value")) meter.value = value;
      const status = arrived ? "已到达 · 正在入库" : formatUpgradeRemaining(finish, now) || "待同步";
      const line = value === null ? status : `${status} · ${value}%`;
      if (row.querySelector("span")!.textContent !== line) row.querySelector("span")!.textContent = line;
    }
    if (!checkDue || !due || this.marketBusy || now < this.nextDeliveryRefresh) return false;
    this.nextDeliveryRefresh = now + 5000;
    return true;
  }

  private renderEquipment(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="equipment"]');
    if (!section || section.classList.contains("hidden")) return;
    const status = section.querySelector<HTMLElement>('[data-role="equipment-status"]');
    const forge = section.querySelector<HTMLElement>('[data-role="equipment-forge"]');
    const equipped = section.querySelector<HTMLElement>('[data-role="equipment-equipped"]');
    const inventory = section.querySelector<HTMLElement>('[data-role="equipment-inventory"]');
    if (!status || !forge || !equipped || !inventory) return;
    const slots = ["头盔", "铠甲", "武器", "坐骑", "饰品"];
    status.textContent = `铁匠铺 Lv${this.blacksmithLevel} · 马厩 Lv${this.stableLevel} · 将领#${this.equipmentHeroId}`;
    forge.textContent = "";
    for (let slot = 0; slot < 5; slot++) {
      for (let tier = 1; tier <= 3; tier++) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.action = "forge-equipment";
        b.dataset.slotType = String(slot);
        b.dataset.tier = String(tier);
        b.textContent = `打造${slots[slot]}T${tier}`;
        forge.appendChild(b);
      }
    }
    const row = (item: EquipmentRow, actions: string[]) => {
      const el = document.createElement("div");
      el.className = "market-offer-row";
      const a = item.attrs ?? {};
      const icon = this.equipmentIcon?.(item.cfg_id);
      if (icon) {
        const img = document.createElement("img");
        img.src = icon;
        img.width = 28;
        img.height = 28;
        img.alt = "";
        img.style.verticalAlign = "middle";
        img.style.marginRight = "6px";
        el.appendChild(img);
      }
      el.append(`${item.name ?? "装备"} Lv${item.enhance_level ?? 0}/${item.max_enhance ?? 0}` +
        ` · 力${a.force ?? 0} 智${a.intel ?? 0} 政${a.politics ?? 0} 统${a.command ?? 0}` +
        (item.speed_pct ? ` · 速${item.speed_pct}%` : "") +
        (item.gems?.length ? ` · 宝珠${item.gems.join(",")}` : "") + " ");
      for (const action of actions) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.action = action;
        b.dataset.equipmentId = String(item.equipment_id ?? 0);
        b.dataset.slotType = String(item.slot_type ?? 0);
        b.textContent = action === "enhance-equipment" ? "强化"
          : action === "socket-gem" ? "镶嵌宝珠"
          : action === "equip-item" ? "穿戴"
          : action === "unequip-item" ? "卸下"
          : action === "train-mount" ? "驯养" : action;
        el.appendChild(b);
      }
      return el;
    };
    equipped.textContent = "";
    for (const item of this.equipped) equipped.appendChild(row(item, ["unequip-item"]));
    inventory.textContent = "";
    for (const item of this.inventory) {
      const actions = ["enhance-equipment", "socket-gem", "equip-item"];
      if (item.slot_type === 3) actions.push("train-mount");
      inventory.appendChild(row(item, actions));
    }
  }

  private renderStorehouse(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="storehouse"]');
    if (!section || section.classList.contains("hidden")) return;
    const status = section.querySelector<HTMLElement>('[data-role="storehouse-status"]');
    if (!status) return;
    const s = this.storehouse;
    const limits = section.querySelector<HTMLElement>('[data-role="storehouse-capacity"]')!;
    const list = section.querySelector('[data-role="storehouse-resources"]')!;
    if (!s) {
      status.textContent = "仓库数据待同步";
      limits.hidden = true;
      list.replaceChildren();
      return;
    }
    status.textContent = (s.level ? `仓库 ${s.level} 级` : "仓库未建造") + ` · 保护比例 ${s.protection_percent ?? 0}%`;
    limits.hidden = false;
    const [limit, bonus] = limits.querySelectorAll("dd");
    limit.textContent = s.capacity_per_resource ? formatPanelNumber(s.capacity_per_resource) : "—";
    bonus.textContent = `+${formatPanelNumber(s.capacity_bonus ?? 0)}`;
    const stock = s.wallet ?? this.wallet();
    const resources = RESOURCE_NAMES.map(([key, name]) => {
      const card = document.createElement("article");
      card.className = "storehouse-resource";
      card.dataset.stockResource = key;
      card.innerHTML = '<div><strong></strong><small></small></div><progress></progress><div><span></span><span></span></div>';
      const amount = stock?.[key] ?? 0;
      const protectedAmount = Math.min(amount, s.protected_amount?.[key] ?? 0);
      card.querySelector("strong")!.textContent = name;
      card.querySelector("small")!.textContent = `库存 ${formatPanelNumber(amount)}`;
      const bar = card.querySelector("progress")!;
      bar.max = Math.max(1, amount);
      bar.value = protectedAmount;
      bar.setAttribute("aria-label", `${name}受保护数量`);
      const [protectedLabel, remainingLabel] = card.querySelectorAll("span");
      protectedLabel.textContent = `受保护 ${formatPanelNumber(protectedAmount)}`;
      remainingLabel.textContent = `未保护 ${formatPanelNumber(amount - protectedAmount)}`;
      return card;
    });
    list.replaceChildren(...resources);
  }

  private renderOffices(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="city-offices"]');
    if (!section || section.classList.contains("hidden")) return;
    const status = section.querySelector<HTMLElement>('[data-role="office-status"]');
    const select = section.querySelector<HTMLSelectElement>('[data-field="office-hero"]');
    if (!status || !select) return;
    const nameOf = (office: number) => {
      const row = this.offices.find((o) => o.office === office);
      return row ? `${row.name} Lv${row.level} 忠诚${row.loyalty}` : "空缺";
    };
    status.textContent = `城守：${nameOf(1)} · 军师：${nameOf(2)} · 主将：${nameOf(3)}`;
    const prev = Number(select.value);
    select.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = this.officeHeroes.length ? "选择将领" : "暂无空闲将领";
    select.appendChild(placeholder);
    for (const h of this.officeHeroes) {
      const id = Number(h.hero_id ?? 0);
      if (id <= 0) continue;
      const option = document.createElement("option");
      option.value = String(id);
      option.textContent = `${h.name ?? "将领"} Lv${h.level ?? 1}`;
      select.appendChild(option);
    }
    if (prev) select.value = String(prev);
  }

  private syncAcademyView(show: boolean): void {
    this.panel.querySelector<HTMLElement>('[data-role="academy-view-switch"]')!.hidden = !show;
    if (show) this.panel.dataset.academyView = this.selectedAcademyView;
    else delete this.panel.dataset.academyView;
    for (const tab of this.panel.querySelectorAll<HTMLButtonElement>("[data-academy-tab]")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.academyTab === this.selectedAcademyView));
    }
  }

  updateResearchCountdown(nowMs = Date.now()): void {
    if (!this.isOpen() || this.selectedSlotKey !== "academy") return;
    const status = this.panel.querySelector<HTMLElement>('[data-role="technic-status"]')!;
    const meter = this.panel.querySelector<HTMLProgressElement>('[data-role="research-progress"]')!;
    const percent = this.panel.querySelector<HTMLElement>('[data-role="research-percent"]')!;
    const job = this.researchJob;
    const finish = job?.finish_at_ms ?? 0;
    const start = job?.started_at_ms ?? 0;
    const remaining = formatUpgradeRemaining(finish, nowMs);
    const active = finish > 0;
    const name = this.technics.find(row => row.tid === job?.tid)?.name ?? "科技";
    const line = active ? `${name} ${job?.target ?? ""} 级 · ${remaining ?? "等待结算"}` : "书院空闲";
    if (status.textContent !== line) status.textContent = line;
    meter.hidden = !active;
    const value = !active ? null : finish <= nowMs ? 100 :
      start > 0 && start < finish ? Math.floor(Math.max(0, (nowMs - start) * 100 / (finish - start))) : null;
    if (value === null) meter.removeAttribute("value");
    else if (!meter.hasAttribute("value") || meter.value !== value) meter.value = value;
    percent.hidden = value === null;
    const label = value === null ? "" : `${value}%`;
    if (percent.textContent !== label) percent.textContent = label;
  }

  shouldRefreshCompletedResearch(nowMs = Date.now()): boolean {
    const finish = this.researchJob?.finish_at_ms ?? 0;
    return this.isOpen() && this.selectedSlotKey === "academy" && finish > 0 && finish <= nowMs;
  }

  private renderTechnics(): void {
    const section = this.panel?.querySelector<HTMLElement>('[data-role="academy-technics"]');
    if (!section || section.classList.contains("hidden")) return;
    this.updateResearchCountdown();
    const read = (role: string) => section.querySelector<HTMLElement>(`[data-role="${role}"]`)!;
    const query = section.querySelector<HTMLInputElement>('[data-field="technic-search"]')!.value.trim().toLowerCase();
    const category = section.querySelector<HTMLSelectElement>('[data-field="technic-category"]')!.value;
    const rows = this.technics.filter(row => (!category || (row.category ?? technicCatalog.find(t => t.tid === row.tid)?.category) === category) &&
      (row.name ?? "").toLowerCase().includes(query));
    const selected = rows.find(row => row.tid === this.selectedTechnicId) ?? rows[0];
    this.selectedTechnicId = selected?.tid ?? 0;
    this.renderTechnicCatalog(read("technic-list"), rows);
    const discovered = this.technics.filter(row => (row.level ?? 0) > 0).length;
    const count = this.technics.length ? `已研习 ${discovered} / ${this.technics.length} 项` : "";
    if (read("technic-count").textContent !== count) read("technic-count").textContent = count;
    read("technic-empty").hidden = rows.length > 0 || this.technicPhase === "loading";
    section.querySelector<HTMLButtonElement>('[data-action="refresh-technics"]')!.disabled = this.technicPhase !== "idle";
    const detail = read("technic-detail");
    detail.hidden = !selected;
    if (selected) this.renderTechnicDetails(detail, selected);
  }

  private renderTechnicCatalog(list: HTMLElement, rows: TechnicRow[]): void {
    const visible = new Set(rows.map(row => row.tid));
    for (const [id, button] of this.visibleTechnicRows) {
      if (!visible.has(id)) {
        button.remove();
        this.visibleTechnicRows.delete(id);
      }
    }
    for (const [index, row] of rows.entries()) {
      const id = row.tid ?? 0;
      let button = this.visibleTechnicRows.get(id);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.dataset.technicId = String(id);
        button.innerHTML = "<strong></strong><small></small>";
        this.visibleTechnicRows.set(id, button);
      }
      if (list.children[index] !== button) list.insertBefore(button, list.children[index] ?? null);
      const name = row.name ?? "科技";
      const level = row.level ?? 0;
      const active = this.researchJob?.tid === id;
      const maxed = (row.max_level ?? 0) > 0 && level >= row.max_level!;
      const status = active ? "研究中" : maxed ? "满级" : row.can_research ? "已解锁" : "未解锁";
      const detail = `${level} 级 · ${status}`;
      if (button.firstElementChild!.textContent !== name) button.firstElementChild!.textContent = name;
      if (button.lastElementChild!.textContent !== detail) button.lastElementChild!.textContent = detail;
      button.setAttribute("aria-pressed", String(id === this.selectedTechnicId));
      button.dataset.unlocked = String(Boolean(row.can_research || maxed));
    }
  }

  private renderTechnicDetails(detail: HTMLElement, row: TechnicRow): void {
    const read = (role: string) => detail.querySelector<HTMLElement>(`[data-role="${role}"]`)!;
    const level = row.level ?? 0;
    const max = row.max_level ?? 0;
    read("technic-name").textContent = row.name ?? "科技";
    const meter = read("technic-progress") as HTMLProgressElement;
    meter.max = Math.max(1, max);
    meter.value = level;
    read("technic-level-range").textContent = `${level} / ${max} 级`;
    const config = technicCatalog.find(tech => tech.tid === row.tid);
    const current = config?.levels.find(tier => tier.level === level);
    const next = config?.levels.find(tier => tier.level === level + 1);
    const effects = Object.entries(next?.bonus ?? current?.bonus ?? {}).flatMap(([key, value]) => {
      if (!TECHNIC_BONUS_LABELS[key]) return [];
      const before = (current?.bonus as Record<string, number> | undefined)?.[key] ?? 0;
      const unit = key.endsWith("_pct") ? "%" : "";
      return [this.technicDetailRow(TECHNIC_BONUS_LABELS[key], next ? `+${before}${unit} → +${value}${unit}` : `+${value}${unit}`)];
    });
    read("technic-effects").replaceChildren(...effects);

    const wallet = this.getSession()?.wallet;
    let shortage = false;
    const costs = RESOURCE_NAMES.flatMap(([key, label]) => {
      const cost = row.next_cost?.[key] ?? 0;
      if (!cost) return [];
      const missing = wallet ? Math.max(0, cost - (wallet[key] ?? 0)) : 0;
      if (missing) shortage = true;
      const value = cost.toLocaleString("zh-CN");
      return [this.technicDetailRow(label, missing ? `${value} · 缺 ${missing.toLocaleString("zh-CN")}` : value, !!missing)];
    });
    read("technic-cost").replaceChildren(...costs);

    const requirements: { label: string; met: boolean }[] = [];
    const requiredLevel = row.academy_level ?? config?.academy_level ?? 0;
    const academyLevel = this.buildingForSlot("academy")?.level ?? 0;
    if (requiredLevel > 0 && level < max) {
      requirements.push({ label: `书院 ${requiredLevel} 级 · 当前 ${academyLevel} 级`, met: academyLevel >= requiredLevel });
    }
    for (const prerequisite of level < max ? config?.prereqs ?? [] : []) {
      const required = this.technics.find(tech => tech.tid === prerequisite.tid);
      const actual = required?.level ?? 0;
      const name = required?.name ?? technicCatalog.find(tech => tech.tid === prerequisite.tid)?.name ?? "前置科技";
      requirements.push({ label: `${name} ${prerequisite.level} 级 · 当前 ${actual} 级`, met: actual >= prerequisite.level });
    }
    if (!row.can_research && level < max && !requirements.some(req => !req.met)) {
      requirements.push({ label: "暂未满足研究条件", met: false });
    }
    read("technic-requirements").replaceChildren(...requirements.map(req => {
      const item = document.createElement("li");
      item.dataset.met = String(req.met);
      item.textContent = `${req.met ? "已满足" : "未满足"} · ${req.label}`;
      return item;
    }));
    const active = (this.researchJob?.finish_at_ms ?? 0) > 0;
    const button = detail.querySelector<HTMLButtonElement>('[data-action="research-technic"]')!;
    button.disabled = this.technicPhase !== "idle" || active || shortage || !row.can_research;
    button.textContent = this.technicPhase === "submitting" ? "正在派发研究" : active ? "正在研究" :
      level >= max ? "已满级" : shortage ? "资源不足" : `研究至 ${level + 1} 级`;
    read("technic-duration").textContent = row.next_time_sec ? `预计 ${formatUpgradeDurationSec(row.next_time_sec)}` : "";
  }

  private technicDetailRow(label: string, value: string, deficit = false): HTMLElement {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const amount = document.createElement("dd");
    term.textContent = label;
    amount.textContent = value;
    row.dataset.deficit = String(deficit);
    row.append(term, amount);
    return row;
  }

  private onClick(ev: Event): void {
    const btn = (ev.target as HTMLElement).closest("button");
    const wallTab = btn?.dataset.wallTab;
    if (wallTab === "defenses" || wallTab === "recovery" || wallTab === "expand") {
      this.wallPane = wallTab;
      this.syncWallPane();
      resetCenterPanelViewportScroll(this.panel);
      return;
    }
    if (btn?.dataset.action === "refresh-wall") {
      if (!btn.disabled) this.onRefreshWall?.();
      return;
    }
    const wallMaximum = btn?.dataset.wallMax;
    if (btn && (wallMaximum === "defenses" || wallMaximum === "recovery")) {
      if (!btn.disabled) {
        this.wallCountInput(wallMaximum).value = btn.value;
        this.renderWallDraft();
      }
      return;
    }
    if (btn?.closest(".wall-options")) {
      if (btn.dataset.defenseType) {
        this.defenseType = Number(btn.dataset.defenseType);
        this.wallCountInput("defenses").value = "1";
      } else {
        this.woundedUnit = Number(btn.dataset.unitId);
        this.wallCountInput("recovery").value = "1";
      }
      this.renderWallDraft();
      return;
    }
    if (btn?.dataset.marketTab) {
      this.marketPane = btn.dataset.marketTab as MarketPane;
      this.syncMarketPane(true);
      resetCenterPanelViewportScroll(this.panel);
      return;
    }
    const warehouseTab = btn?.dataset.warehouseTab;
    if (warehouseTab === "stock" || warehouseTab === "expand") {
      this.warehousePane = warehouseTab;
      this.syncWarehousePane(true);
      resetCenterPanelViewportScroll(this.panel);
      return;
    }
    const direction = btn?.dataset.merchantMode;
    if (direction === "buy" || direction === "sell") {
      this.merchantDirection = direction;
      this.updateMarketDrafts();
      return;
    }
    if (btn?.dataset.action === "refresh-market") {
      if (!btn.disabled) this.onRefreshMarket?.();
      return;
    }
    if (btn?.dataset.action === "refresh-storehouse") {
      this.onRefreshStorehouse?.();
      return;
    }
    const academyTab = btn?.dataset.academyTab;
    if (academyTab === "research" || academyTab === "expand") {
      this.selectedAcademyView = academyTab;
      this.syncAcademyView(true);
      resetCenterPanelViewportScroll(this.panel);
      return;
    }
    if (btn?.dataset.technicId) {
      this.selectedTechnicId = Number(btn.dataset.technicId);
      this.renderTechnics();
      return;
    }
    if (btn?.dataset.action === "refresh-technics") {
      if (!btn.disabled) this.onRefreshTechnics?.();
      return;
    }
    if (btn?.getAttribute("data-action") === "jump-prerequisite-hall") {
      this.selectSlot("hall");
      return;
    }
    if (btn?.getAttribute("data-action") === "claim-phase-reward") {
      this.onPhaseClaim?.();
      return;
    }
    if (btn?.getAttribute("data-action") === "claim-achievement") {
      this.onAchievementAction?.(Number(btn.dataset.achievementId ?? 0));
      return;
    }
    if (btn?.getAttribute("data-action") === "fight-arena") {
      const section = this.panel.querySelector<HTMLElement>('[data-role="drill-tactics"]');
      const opponent = Number(section?.querySelector<HTMLSelectElement>('[data-field="arena-opponent"]')?.value ?? 0);
      const unit = Number(section?.querySelector<HTMLSelectElement>('[data-field="arena-unit"]')?.value ?? 0);
      const count = Number(section?.querySelector<HTMLInputElement>('[data-field="arena-count"]')?.value ?? 0);
      this.onArenaAction?.("fight", opponent, unit, count);
      return;
    }
    if (btn?.getAttribute("data-action") === "campaign-add-unit") {
      const rows = this.panel.querySelectorAll('[data-role="campaign-unit-row"]').length;
      if (rows < 5) this.addCampaignRow();
      return;
    }
    if (btn?.getAttribute("data-action") === "campaign-remove-unit") {
      const rows = this.panel.querySelectorAll('[data-role="campaign-unit-row"]');
      if (rows.length > 1) btn.closest('[data-role="campaign-unit-row"]')?.remove();
      this.updateCampaignFormationState();
      return;
    }
    if (btn?.getAttribute("data-action") === "fight-campaign") {
      const section = this.panel.querySelector<HTMLElement>('[data-role="drill-tactics"]');
      const stage = Number(section?.querySelector<HTMLSelectElement>('[data-field="campaign-stage"]')?.value ?? 0);
      const attacker = this.campaignFormation();
      const total = attacker.reduce((sum, row) => sum + row.count, 0);
      const cap = this.selectedCampaignCap();
      const status = section?.querySelector<HTMLElement>('[data-role="campaign-status"]');
      if (attacker.length === 0) {
        if (status) status.textContent = "请至少配置一个兵种";
        return;
      }
      if (cap > 0 && total > cap) {
        if (status) status.textContent = `借调兵力 ${total} 超出关卡上限 ${cap}`;
        return;
      }
      this.onCampaignAction?.("fight", stage, attacker);
      return;
    }
    const specialAction = btn?.getAttribute("data-action");
    if (specialAction && ["refresh-special", "claim-special-tax", "recruit-special"].includes(specialAction)) {
      const section = this.panel.querySelector<HTMLElement>('[data-role="rank"]');
      const unit = Number(section?.querySelector<HTMLSelectElement>('[data-field="special-unit"]')?.value ?? 0);
      const count = Number(section?.querySelector<HTMLInputElement>('[data-field="special-count"]')?.value ?? 0);
      this.onSpecialAction?.(specialAction, unit, count);
      return;
    }
    const diplomacyAction = btn?.getAttribute("data-action");
    if (diplomacyAction && ["guild-friendly", "guild-hostile", "station-garrison", "withdraw-garrison"].includes(diplomacyAction)) {
      const section = this.panel.querySelector<HTMLElement>('[data-role="diplomacy"]');
      const guild = Number(section?.querySelector<HTMLInputElement>('[data-field="guild-id"]')?.value ?? 0);
      const target = Number(section?.querySelector<HTMLInputElement>('[data-field="target-guild"]')?.value ?? 0);
      const city = Number(section?.querySelector<HTMLInputElement>('[data-field="garrison-city"]')?.value ?? 0);
      const from = Number(section?.querySelector<HTMLInputElement>('[data-field="garrison-from"]')?.value ?? 0);
      const unit = Number(section?.querySelector<HTMLInputElement>('[data-field="garrison-unit"]')?.value ?? 0);
      const count = Number(section?.querySelector<HTMLInputElement>('[data-field="garrison-count"]')?.value ?? 0);
      this.onDiplomacyAction?.(diplomacyAction, guild, target, city, unit, count, from);
      return;
    }
    if (btn?.getAttribute("data-action") === "use-truce") {
      this.onRankAction?.("truce", "", 0, 0);
      return;
    }
    if (btn?.getAttribute("data-action") === "promote-rank") {
      this.onRankAction?.("promote", "", 0, 0);
      return;
    }
    if (btn?.getAttribute("data-action") === "transfer-troops") {
      const section = this.panel.querySelector<HTMLElement>('[data-role="rank"]');
      const target = Number(section?.querySelector<HTMLInputElement>('[data-field="transfer-city"]')?.value ?? 0);
      const unit = Number(section?.querySelector<HTMLInputElement>('[data-field="transfer-unit"]')?.value ?? 0);
      const count = Number(section?.querySelector<HTMLInputElement>('[data-field="transfer-count"]')?.value ?? 0);
      this.onRankAction?.("transfer", String(unit), target, count);
      return;
    }
    if (btn?.getAttribute("data-action") === "found-city") {
      const section = this.panel.querySelector<HTMLElement>('[data-role="rank"]');
      const name = section?.querySelector<HTMLInputElement>('[data-field="found-name"]')?.value?.trim() || "新城";
      const x = Number(section?.querySelector<HTMLInputElement>('[data-field="found-x"]')?.value ?? 0);
      const y = Number(section?.querySelector<HTMLInputElement>('[data-field="found-y"]')?.value ?? 0);
      this.onRankAction?.("found", name, x, y);
      return;
    }
    if (btn?.getAttribute("data-action") === "cast-trick") {
      const trickType = Number(btn?.dataset.trickType ?? 0);
      const target = Number(this.panel.querySelector<HTMLInputElement>('[data-field="trick-march"]')?.value ?? 0);
      this.onTrickAction?.(trickType, target);
      return;
    }
    const historicalAction = btn?.getAttribute("data-action");
    if (historicalAction === "search-historical" || historicalAction === "persuade-historical") {
      this.onHistoricalAction?.(historicalAction, Number(btn?.dataset.npcCfgId ?? 0));
      return;
    }
    const equipmentAction = btn?.getAttribute("data-action");
    if (equipmentAction && ["forge-equipment", "enhance-equipment", "socket-gem", "equip-item", "unequip-item", "train-mount"].includes(equipmentAction)) {
      this.onEquipmentAction?.(equipmentAction, Number(btn?.dataset.slotType ?? 0), Number(btn?.dataset.tier ?? 1),
        Number(btn?.dataset.equipmentId ?? 0), 1);
      return;
    }
    if (btn?.getAttribute("data-action") === "run-drill") {
      this.onRunDrill?.();
      return;
    }
    if (btn?.getAttribute("data-action") === "save-tactic") {
      const section = this.panel.querySelector<HTMLElement>('[data-role="drill-tactics"]');
      const unitCfgId = Number(section?.querySelector<HTMLSelectElement>('[data-field="tactic-troop"]')?.value ?? 1);
      const targetType = Number(section?.querySelector<HTMLSelectElement>('[data-field="tactic-target"]')?.value ?? -1);
      const hold = !!section?.querySelector<HTMLInputElement>('[data-field="tactic-hold"]')?.checked;
      this.onTacticAction?.(unitCfgId, targetType, hold);
      return;
    }
    const marketAction = btn?.getAttribute("data-action");
    if (marketAction && ["buy-merchant", "sell-merchant", "create-offer", "cancel-offer", "buy-offer"].includes(marketAction)) {
      if (btn?.disabled || this.marketBusy) return;
      const creating = marketAction === "create-offer";
      const resource = Number(this.marketInput(creating ? "offer-resource" : "market-resource").value);
      const amount = readPositiveInteger(this.marketInput<HTMLInputElement>(creating ? "offer-amount" : "market-amount"));
      const price = creating ? Math.round(this.marketInput<HTMLInputElement>("offer-price").valueAsNumber * 1000) : 0;
      const hours = Number(this.marketInput("offer-hours").value);
      this.onMarketAction?.(marketAction, resource, amount, price, hours, Number(btn?.dataset.offerId ?? 0));
      return;
    }
    const wallAction = btn?.dataset.action;
    if (btn && (wallAction === "build-defense" || wallAction === "heal-wounded")) {
      if (!btn.disabled && !this.wallBusy) {
        const build = wallAction === "build-defense";
        const count = readPositiveInteger(this.wallCountInput(build ? "defenses" : "recovery"));
        if (count > 0) this.onWallAction?.(wallAction, build ? this.defenseType : this.woundedUnit, count);
      }
      return;
    }
    const officeAction = btn?.getAttribute("data-action");
    if (officeAction && officeAction.endsWith("-office")) {
      const section = this.panel.querySelector<HTMLElement>('[data-role="city-offices"]');
      const office = Number(section?.querySelector<HTMLSelectElement>('[data-field="office-kind"]')?.value ?? 0);
      const heroId = Number(section?.querySelector<HTMLSelectElement>('[data-field="office-hero"]')?.value ?? 0);
      const action = officeAction.replace("-office", "");
      if (action === "pay" || action === "reward" || action === "appoint") {
        if (action === "appoint" && (!heroId || !office)) return;
      }
      this.onOfficeAction?.(action, office, heroId);
      return;
    }
    if (btn?.getAttribute("data-action") === "research-technic") {
      if (this.selectedTechnicId > 0 && !btn.disabled) this.onResearchTechnic?.(this.selectedTechnicId);
      return;
    }
    if (btn?.getAttribute("data-action") === "demolish-building") {
      const slotKey = this.selectedSlotKey;
      if (!slotKey || btn.disabled || !this.buildingForSlot(slotKey)) return;
      this.onDemolish?.(slotKey);
      return;
    }
    if (!btn || btn.getAttribute("data-action") !== "confirm-upgrade") return;
    // State may have hydrated/changed since the last paint; never submit an old preview.
    this.render();
    const slotKey = this.selectedSlotKey;
    if (!slotKey || btn.disabled) return;
    const building = this.buildingForSlot(slotKey);
    const level = building?.level ?? 0;
    const preview = previewUpgradeCost(slotKey, level, this.wallet());
    if (!preview?.canAfford) {
      this.setFormError(preview?.insufficientHint ?? "资源不足");
      this.render();
      return;
    }
    this.setFormError(null);
    this.onUpgrade(slotKey, preview.buildingCfgId);
  }
}

function formatPanelNumber(value: number): string {
  return value.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
}

function readPositiveInteger(input: HTMLInputElement): number {
  const n = input.valueAsNumber;
  return input.validity.valid && Number.isSafeInteger(n) && n > 0 ? n : 0;
}
