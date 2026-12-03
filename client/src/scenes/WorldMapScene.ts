import type { AssetLoader } from "@/engine/AssetLoader";
import { MARCH_PHASE_MARCHING, MARCH_PHASE_RETURNING } from "@/net/marchArrival";
import type { GatewayPort } from "@/net/GatewayClient";
import type { MainCitySession } from "@/net/bootstrapSession";
import type { BattleReportMarch } from "@/net/battleReportDetailSummary";
import { formatTroopStacks, MARCH_PHASE_RETURNED, type MarchSummary } from "@/net/militaryFormat";
import {
  clampCamera,
  fetchRadius,
  projectTile,
  terrainFill,
  terrainLabel,
  tileAtScreen,
  visibleTileBounds,
  zoomAround,
  MAX_ZOOM,
  MIN_ZOOM,
  type Camera,
  type ViewportSize,
} from "./worldMapMath";
import {
  worldCityAssetId,
  worldFlagAssetId,
  worldSpecialCityAssetId,
  worldSpecialCityLandmarkAssetId,
  worldMarchAssetId,
  worldResourceAssetId,
  worldTileAssetId,
} from "./worldMapArt";
import {
  buildWorldMapTileActionSpecs,
  worldMapActionDataAction,
  type WorldMapTileActionSpec,
} from "@/ui/worldMapTileDetailActions";
import {
  marchInterpolatedTile,
  nextMarchRefreshDelay,
  worldMapMarchNeedsAnimation,
  type WorldMapMarchDrawInput,
} from "@/net/worldMapMarchInterp";

import type { MarchDestination } from "@/net/marchFormSummary";

export type WorldMapDeps = {
  gateway: () => GatewayPort;
  getSession: () => MainCitySession | null;
  onMarchTarget: (destination: MarchDestination, marchPurpose?: number) => void;
  /** 采集/野地管理等次要入口：回主城并打开「世界」面板定位格点。 */
  onOpenWorldAtTile?: (x: number, y: number, prepareGather: boolean) => void;
  onTrackMarch?: (marchId: number, originCityId?: number) => void;
  onCloseTracking?: () => boolean;
  /** Optional R1-S6 art; procedural shapes remain the fallback. */
  assets?: AssetLoader;
};

type SpecialCityMarker = {
  city_cfg_id: number;
  city_type: number;
  name: string;
  x: number;
  y: number;
  owner_guild_id: number;
  owner_guild_name: string;
  garrison: number;
  hero_name: string;
  unit_name: string;
  min_phase: number;
  locked: boolean;
  lock_reason: string;
};

type Tile = {
  x: number;
  y: number;
  terrain: number;
  level: number;
  max_level: number;
  province_id: number;
  province_name: string;
  owner_player_id: number;
  owner_city_id: number;
  owner_name: string;
  npc_kind: number;
  npc_level: number;
  city_level: number;
  in_battle: boolean;
};

type MarchLine = WorldMapMarchDrawInput & {
  march_id: number;
  owner_player_id: number;
  origin_city_id?: number;
  purpose?: number;
};

type Province = { province_id: number; name: string; x: number; y: number };

type TileDetail = {
  tile: Tile;
  actions: string[];
  garrison_tier: number;
  resource_bonus_percent: number;
  distance_from_capital: number;
  recent_scout?: { tier?: number; detail?: string; created_at_ms?: number };
};

function textForMarkup(value: string): string {
  const span = document.createElement("span");
  span.textContent = value;
  return span.innerHTML;
}

const MAP_SIZE = 500;
const FETCH_DELAY_MS = 140;
const SCOUT_PURPOSE = 2;

function scoutReadout(raw: string | undefined): { summary: string; facts: string[] } {
  const empty = { summary: "未获得守军数据", facts: [] };
  if (!raw) return empty;
  try {
    const data = JSON.parse(raw) as {
      defender_troops?: number; hero_name?: string; hero_level?: number;
      troops?: { UnitCfgID?: number; Count?: number }[];
      hero_force?: number; hero_intel?: number; loot?: Record<string, number>;
    } | null;
    if (!data) return empty;
    const lines: string[] = [];
    const facts: string[] = [];
    if (Number.isSafeInteger(data.defender_troops)) lines.push(`守军 ${data.defender_troops!.toLocaleString("zh-CN")} 人`);
    if (data.hero_name) lines.push(`守将 ${data.hero_name}${data.hero_level ? ` · ${data.hero_level} 级` : ""}`);
    if (data.troops?.length) {
      const stacks = formatTroopStacks(data.troops.map(t => ({ unit_cfg_id: t.UnitCfgID, count: t.Count })));
      if (stacks && stacks !== "无") facts.push(stacks);
    }
    const heroStats = [[data.hero_force, "武力"], [data.hero_intel, "智力"]] as const;
    const attributes = heroStats.filter(([value]) => Number.isSafeInteger(value))
      .map(([value, label]) => `${label} ${value}`);
    if (attributes.length) facts.push(attributes.join(" · "));
    const resources = [["food", "粮食"], ["wood", "木材"], ["stone", "石料"], ["iron", "铁矿"], ["gold", "黄金"]] as const;
    const loot = resources.flatMap(([key, label]) => {
      const value = data.loot?.[key];
      return value && value > 0 && Number.isSafeInteger(value) ? [`${label} ${value.toLocaleString("zh-CN")}`] : [];
    });
    if (loot.length) facts.push(`可见战利品 · ${loot.join("、")}`);
    return { summary: lines.join(" · ") || empty.summary, facts };
  } catch {
    return empty;
  }
}

/** Full-screen isometric world map. Owns its canvas and detail card; the main
 *  city scene keeps running underneath and the gateway connection is untouched. */
export class WorldMapScene {
  private layer!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private detail!: HTMLElement;
  private marchTargets!: HTMLElement;
  private statusEl!: HTMLElement;
  private provinceSelect!: HTMLSelectElement;
  private marchButtons = new Map<number, HTMLButtonElement>();
  private battlefield: BattleReportMarch | undefined;
  private returnsToReport = false;
  private trackedMarchId: number | null = null;

  private camera: Camera = { centerX: 60, centerY: 60, zoom: 1 };
  private tiles = new Map<string, Tile>();
  private marches: MarchLine[] = [];
  private provinces: Province[] = [];
  private selected: { x: number; y: number } | null = null;
  private marchDestination: MarchDestination | null = null;
  private tileDetailRead = 0;
  private specialCities: SpecialCityMarker[] = [];
  private fetchTimer: number | null = null;
  private fetchGeneration = 0;
  private renderQueued = false;
  private canvasResizeObserver: ResizeObserver | undefined;
  private dragging = false;
  private dragMoved = 0;
  private dragLast: { x: number; y: number } | null = null;
  private pointerId: number | null = null;
  private opened = false;
  private returnFocus: HTMLElement | null = null;
  private onKeyDown: ((ev: KeyboardEvent) => void) | null = null;

  constructor(private readonly parent: HTMLElement, private readonly deps: WorldMapDeps) {}

  attach(): void {
    this.layer = document.createElement("div");
    this.layer.className = "world-map-layer world-map-scene hidden";
    this.layer.dataset.role = "world-map-layer";
    this.layer.innerHTML = `
      <div class="world-map-header world-map-header-bar" data-role="world-map-header">
        <div class="map-heading"><strong>世界地图</strong><span class="world-map-coords" data-role="world-map-coords"></span></div>
        <form class="map-search">
          <select data-field="province" aria-label="选择州郡"><option value="">州郡</option></select>
          <label>横 <input aria-label="横坐标" type="number" min="0" max="499" required data-field="jump-x" /></label>
          <label>纵 <input aria-label="纵坐标" type="number" min="0" max="499" required data-field="jump-y" /></label>
          <button type="submit" data-action="world-map-jump">定位</button>
        </form>
        <div class="map-view-actions">
          <button type="button" data-action="world-map-home">定位主城</button>
          <button type="button" data-action="world-map-zoom-out" aria-label="缩小">−</button>
          <button type="button" data-action="world-map-zoom-in" aria-label="放大">＋</button>
          <button type="button" data-action="world-map-close" data-role="world-map-back">返回主城</button>
        </div>
      </div>
      <div class="world-map-canvas-wrap" data-role="world-map-canvas-wrap">
        <canvas data-role="world-map-canvas" tabindex="-1"></canvas>
        <div class="world-map-march-targets" data-role="world-map-march-targets"></div>
      </div>
      <div class="map-footer">
        <div class="world-map-status world-map-status-line" data-role="world-map-status"></div>
        <div class="world-map-legend world-map-legend-bar">
          ${[0, 1, 4, 3, 5, 6, 2, 7].map(id =>
            `<span><i class="world-map-legend-swatch" style="background:${terrainFill(id)}"></i>${terrainLabel(id)}</span>`,
          ).join("")}
          <span><i class="world-map-legend-swatch world-map-huangjin-swatch"></i>黄巾</span>
        </div>
      </div>
      <aside class="world-map-detail world-map-detail-card hidden" data-role="world-map-detail" aria-label="格点详情"></aside>
    `;
    this.canvas = this.layer.querySelector('[data-role="world-map-canvas"]') as HTMLCanvasElement;
    this.detail = this.layer.querySelector('[data-role="world-map-detail"]') as HTMLElement;
    this.marchTargets = this.layer.querySelector('[data-role="world-map-march-targets"]') as HTMLElement;
    this.statusEl = this.layer.querySelector('[data-role="world-map-status"]') as HTMLElement;
    this.provinceSelect = this.layer.querySelector('[data-field="province"]') as HTMLSelectElement;
    this.parent.appendChild(this.layer);

    this.layer.querySelector("form")!.addEventListener("submit", event => {
      event.preventDefault();
      const x = this.layer.querySelector<HTMLInputElement>('[data-field="jump-x"]')!.valueAsNumber;
      const y = this.layer.querySelector<HTMLInputElement>('[data-field="jump-y"]')!.valueAsNumber;
      if (Number.isInteger(x) && Number.isInteger(y)) this.jumpTo(x, y);
    });
    this.layer.addEventListener("click", this.onClick);
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    if (typeof ResizeObserver !== "undefined") {
      this.canvasResizeObserver = new ResizeObserver(this.onResize);
      this.canvasResizeObserver.observe(this.canvas);
    }
    window.addEventListener("resize", this.onResize);
  }

  detach(): void {
    this.close();
    if (this.onKeyDown) window.removeEventListener("keydown", this.onKeyDown);
    this.onKeyDown = null;
    this.layer?.removeEventListener("click", this.onClick);
    this.canvas?.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas?.removeEventListener("pointermove", this.onPointerMove);
    this.canvas?.removeEventListener("pointerup", this.onPointerUp);
    this.canvas?.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas?.removeEventListener("wheel", this.onWheel);
    this.canvasResizeObserver?.disconnect();
    this.canvasResizeObserver = undefined;
    window.removeEventListener("resize", this.onResize);
    this.layer?.remove();
  }

  isOpen(): boolean {
    return this.opened;
  }

  open(centerX: number, centerY: number): void {
    if (!this.layer) return;
    if (!this.opened && document.activeElement instanceof HTMLElement) this.returnFocus = document.activeElement;
    this.opened = true;
    this.battlefield = undefined;
    this.returnsToReport = false;
    this.layer.querySelector('[data-role="world-map-back"]')!.textContent = "返回主城";
    this.camera = clampCamera({ centerX, centerY, zoom: this.camera.zoom }, MAP_SIZE);
    this.layer.classList.remove("hidden");
    this.selected = null;
    this.layer.querySelector<HTMLInputElement>('[data-field="jump-x"]')!.value = String(Math.round(this.camera.centerX));
    this.layer.querySelector<HTMLInputElement>('[data-field="jump-y"]')!.value = String(Math.round(this.camera.centerY));
    delete this.statusEl.dataset.loadedTiles;
    this.hideDetail();
    this.resizeCanvas();
    this.requestRender();
    this.scheduleFetch(0);
    void this.refreshSpecialCities();
    this.setStatus("拖拽平移，滚轮或按钮缩放；点击格点查看详情。");
    if (!this.onKeyDown) {
      this.onKeyDown = (ev: KeyboardEvent) => {
        if (!this.opened || ev.defaultPrevented || ev.key !== "Escape") return;
        if (this.deps.onCloseTracking?.()) {
          ev.preventDefault();
          return;
        }
        if (!this.detail.classList.contains("hidden")) {
          ev.preventDefault();
          this.hideDetail();
          return;
        }
        ev.preventDefault();
        this.close();
      };
      window.addEventListener("keydown", this.onKeyDown);
    }
  }

  openAtTile(x: number, y: number, context?: { march?: BattleReportMarch; source?: "fields" }): void {
    const size = this.size();
    const point = projectTile(x, y, this.camera, size);
    const sameTile = this.selected?.x === x && this.selected.y === y;
    const keepCamera = sameTile &&
      point.x >= 16 && point.x <= size.width - 16 && point.y >= 16 && point.y <= size.height - 16;
    const returnsToReport = context ? context.source !== "fields" : this.opened && this.returnsToReport;
    const battle = context ? context.march : this.opened && sameTile ? this.battlefield : undefined;
    this.open(keepCamera ? this.camera.centerX : x, keepCamera ? this.camera.centerY : y);
    if (!this.opened) return;
    this.battlefield = battle;
    this.returnsToReport = returnsToReport;
    const back = this.layer.querySelector('[data-role="world-map-back"]')!;
    if (returnsToReport) back.textContent = "返回战报";
    else if (context?.source === "fields") back.textContent = "返回野地管理";
    void this.selectTile(x, y, true);
  }

  getMarchTiming(id: number) {
    return this.marches.find(march => march.march_id === id);
  }

  setTrackedMarch(id: number | null): void {
    this.trackedMarchId = id;
    for (const [marchId, button] of this.marchButtons) button.setAttribute("aria-pressed", String(marchId === id));
  }

  refreshMarchRoutes(): void {
    this.scheduleFetch(0);
  }

  syncBattlefieldMarches(marches: readonly MarchSummary[]): void {
    const battle = this.battlefield;
    if (!this.opened || battle?.return_state !== "returning" || !battle.march_id) return;
    if (!marches.some(march => march.march_id === battle.march_id && march.phase === MARCH_PHASE_RETURNED)) return;
    this.battlefield = { ...battle, return_state: "returned" };
    this.renderBattlefieldReturn();
  }

  close(): void {
    const focus = this.opened ? this.returnFocus : null;
    this.opened = false;
    this.deps.onCloseTracking?.();
    this.fetchGeneration++;
    this.marches = [];
    this.trackedMarchId = null;
    this.marchButtons.clear();
    this.marchTargets?.replaceChildren();
    this.dragging = false;
    this.dragLast = null;
    if (this.fetchTimer != null) {
      window.clearTimeout(this.fetchTimer);
      this.fetchTimer = null;
    }
    this.layer?.classList.add("hidden");
    this.hideDetail();
    this.returnFocus = null;
    if (focus?.isConnected && !focus.closest(".hidden,[hidden]")) focus.focus({ preventScroll: true });
  }

  private onResize = (): void => {
    if (!this.opened) return;
    this.resizeCanvas();
    this.requestRender();
    this.scheduleFetch();
  };

  private resizeCanvas(): void {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.size();
    const pixelWidth = Math.max(1, Math.round(width * dpr));
    const pixelHeight = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width === pixelWidth && this.canvas.height === pixelHeight) return;
    this.canvas.width = pixelWidth;
    this.canvas.height = pixelHeight;
    const ctx = this.canvas.getContext("2d");
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private size(): { width: number; height: number } {
    return { width: this.canvas.clientWidth || 960, height: this.canvas.clientHeight || 540 };
  }

  private onClick = (ev: MouseEvent): void => {
    const target = (ev.target as HTMLElement).closest("[data-action]") as HTMLElement | null;
    if (!target) return;
    switch (target.dataset.action) {
      case "world-map-close":
        this.close();
        break;
      case "world-map-detail-close":
        this.hideDetail();
        this.canvas.focus({ preventScroll: true });
        break;
      case "world-map-track-march": {
        const march = this.marches.find(row => row.march_id === Number(target.dataset.marchId));
        if (march && march.owner_player_id === this.deps.getSession()?.player.player_id) {
          this.hideDetail();
          this.setTrackedMarch(march.march_id);
          this.deps.onTrackMarch?.(march.march_id, march.origin_city_id);
        }
        break;
      }
      case "world-map-retry-tile":
        if (this.selected) void this.selectTile(this.selected.x, this.selected.y, true);
        break;
      case "world-map-home": {
        const session = this.deps.getSession();
        if (session) this.jumpTo(session.cityX ?? 60, session.cityY ?? 60);
        break;
      }
      case "world-map-zoom-in":
        this.setZoom(Math.min(MAX_ZOOM, this.camera.zoom + 0.5));
        break;
      case "world-map-zoom-out":
        this.setZoom(Math.max(MIN_ZOOM, this.camera.zoom - 0.5));
        break;
      case "world-map-march": {
        const destination = this.marchDestination;
        if (!destination) break;
        const purpose = Number(target.getAttribute("data-march-purpose"));
        this.close();
        this.deps.onMarchTarget(destination, Number.isFinite(purpose) && purpose > 0 ? purpose : undefined);
        break;
      }
      case "world-map-open-world": {
        const x = this.selected?.x ?? this.camera.centerX;
        const y = this.selected?.y ?? this.camera.centerY;
        this.close();
        this.deps.onOpenWorldAtTile?.(x, y, target.dataset.ownedAction === "gather");
        break;
      }
    }
  };

  private onProvinceChange = (): void => {
    const value = Number(this.provinceSelect.value);
    const province = this.provinces.find((item) => item.province_id === value);
    if (province) this.jumpTo(province.x, province.y);
  };

  private jumpTo(x: number, y: number): void {
    this.deps.onCloseTracking?.();
    this.hideDetail();
    this.camera = clampCamera({ ...this.camera, centerX: x, centerY: y }, MAP_SIZE);
    this.requestRender();
    this.scheduleFetch(0);
  }

  private setZoom(zoom: number): void {
    const size = this.size();
    this.camera = clampCamera(zoomAround(this.camera, { x: size.width / 2, y: size.height / 2 }, size, zoom), MAP_SIZE);
    this.requestRender();
    this.scheduleFetch();
  }

  private onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 || this.dragging) return;
    this.dragging = true;
    this.dragMoved = 0;
    this.dragLast = { x: ev.clientX, y: ev.clientY };
    this.pointerId = ev.pointerId;
    this.canvas.setPointerCapture?.(ev.pointerId);
    this.canvas.style.cursor = "grabbing";
  };

  private onPointerMove = (ev: PointerEvent): void => {
    if (!this.dragging || !this.dragLast || ev.pointerId !== this.pointerId) return;
    const dx = ev.clientX - this.dragLast.x;
    const dy = ev.clientY - this.dragLast.y;
    this.dragLast = { x: ev.clientX, y: ev.clientY };
    this.dragMoved += Math.abs(dx) + Math.abs(dy);
    const halfW = 32 * this.camera.zoom;
    const halfH = 16 * this.camera.zoom;
    // Screen delta back to tile delta on the isometric lattice.
    const tileDx = dx / halfW / 2 + dy / halfH / 2;
    const tileDy = dy / halfH / 2 - dx / halfW / 2;
    this.camera = clampCamera(
      { ...this.camera, centerX: this.camera.centerX - tileDx, centerY: this.camera.centerY - tileDy },
      MAP_SIZE,
    );
    this.requestRender();
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (!this.dragging || ev.pointerId !== this.pointerId) return;
    this.dragging = false;
    this.canvas.style.cursor = "grab";
    if (this.pointerId != null && this.canvas.hasPointerCapture?.(this.pointerId)) {
      this.canvas.releasePointerCapture?.(this.pointerId);
    }
    this.pointerId = null;
    this.dragLast = null;
    if (ev.type !== "pointercancel" && this.dragMoved < 6) {
      const rect = this.canvas.getBoundingClientRect();
      const tile = tileAtScreen(
        { x: ev.clientX - rect.left, y: ev.clientY - rect.top },
        this.camera,
        this.size(),
      );
      if (tile.x >= 0 && tile.y >= 0 && tile.x < MAP_SIZE && tile.y < MAP_SIZE) {
        void this.selectTile(tile.x, tile.y);
      }
    }
    this.scheduleFetch();
  };

  private onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const size = this.size();
    const next = ev.deltaY < 0 ? MAX_ZOOM : MIN_ZOOM;
    this.camera = clampCamera(
      zoomAround(this.camera, { x: ev.clientX - rect.left, y: ev.clientY - rect.top }, size, next),
      MAP_SIZE,
    );
    this.requestRender();
    this.scheduleFetch();
  };

  private scheduleFetch(delay = FETCH_DELAY_MS): void {
    if (!this.opened) return;
    if (this.fetchTimer != null) window.clearTimeout(this.fetchTimer);
    this.fetchTimer = window.setTimeout(() => {
      this.fetchTimer = null;
      void this.fetchViewport();
    }, delay);
  }

  private async fetchViewport(): Promise<void> {
    const gateway = this.deps.gateway();
    if (!this.opened || !gateway) return;
    const generation = ++this.fetchGeneration;
    const radius = fetchRadius(this.camera, this.size());
    try {
      const reply = (await gateway.getWorldViewport(
        Math.round(this.camera.centerX),
        Math.round(this.camera.centerY),
        radius.x,
        radius.y,
      )) as { tiles?: Tile[]; marches?: MarchLine[]; provinces?: Province[] };
      if (!this.opened || generation !== this.fetchGeneration) return;
      if (this.tiles.size > 20000) this.tiles.clear();
      for (const tile of reply.tiles ?? []) this.tiles.set(`${tile.x}:${tile.y}`, tile);
      const wasScouting = this.isScoutingSelection();
      this.marches = reply.marches ?? [];
      for (const [id, marker] of this.marchButtons) {
        if (this.marches.some(march => march.march_id === id)) continue;
        marker.remove();
        this.marchButtons.delete(id);
      }
      if (wasScouting && !this.isScoutingSelection() && this.selected && !this.detail.classList.contains("hidden")) {
        void this.selectTile(this.selected.x, this.selected.y, true);
      } else {
        this.updateScoutStatus();
      }
      if (reply.provinces?.length) {
        this.provinces = reply.provinces;
        this.fillProvinceSelect();
      }
      this.statusEl.dataset.loadedTiles = String(reply.tiles?.length ?? 0);
      this.setStatus(
        `${terrainLabel(this.tiles.get(`${Math.round(this.camera.centerX)}:${Math.round(this.camera.centerY)}`)?.terrain ?? -1)} · 行军 ${this.marches.length} 条`,
      );
      this.requestRender();
    } catch {
      if (generation === this.fetchGeneration) {
        this.setStatus("地图载入失败，移动地图或重新定位即可重试。");
      }
    }
    if (this.opened && generation === this.fetchGeneration && this.fetchTimer == null) {
      const delay = nextMarchRefreshDelay(this.marches, Date.now());
      if (delay != null) this.scheduleFetch(delay);
    }
  }

  private fillProvinceSelect(): void {
    if (this.provinceSelect.options.length > 1) return;
    for (const province of this.provinces) {
      const option = document.createElement("option");
      option.value = String(province.province_id);
      option.textContent = province.name;
      this.provinceSelect.appendChild(option);
    }
    this.provinceSelect.addEventListener("change", this.onProvinceChange);
  }

  private async refreshSpecialCities(): Promise<void> {
    const gateway = this.deps.gateway();
    if (!gateway) return;
    try {
      const res = (await gateway.listSpecialCities()) as { cities?: Record<string, unknown>[] };
      this.specialCities = (res.cities ?? []).map((row) => ({
        city_cfg_id: Number(row.city_cfg_id ?? 0),
        city_type: Number(row.city_type ?? 1),
        name: String(row.name ?? "名城"),
        x: Number(row.x ?? 0),
        y: Number(row.y ?? 0),
        owner_guild_id: Number(row.owner_guild_id ?? 0),
        owner_guild_name: String(row.owner_guild_name ?? ""),
        garrison: Number(row.garrison ?? 0),
        hero_name: String(row.hero_name ?? ""),
        unit_name: String(row.unit_name ?? ""),
        min_phase: Number(row.min_phase ?? 1),
        locked: Boolean(row.locked),
        lock_reason: String(row.lock_reason ?? ""),
      }));
      this.requestRender();
    } catch {
      /* markers are optional; the hall panel remains authoritative */
    }
  }

  private specialCityAt(x: number, y: number): SpecialCityMarker | undefined {
    return this.specialCities.find((city) => city.x === x && city.y === y);
  }

  private async selectTile(x: number, y: number, preserveBattle = false): Promise<void> {
    this.deps.onCloseTracking?.();
    if (!preserveBattle) this.battlefield = undefined;
    this.selected = { x, y };
    this.hideDetail();
    const read = this.tileDetailRead;
    this.requestRender();
    const special = this.specialCityAt(x, y);
    if (special) {
      this.showSpecialCityDetail(special);
      return;
    }
    const gateway = this.deps.gateway();
    if (!gateway) return;
    this.showTileStatus(x, y, "正在读取格点…");
    try {
      const detail = (await gateway.getWorldTileDetail(x, y)) as TileDetail;
      if (!this.opened || this.tileDetailRead !== read) return;
      this.showDetail(detail);
    } catch {
      if (this.opened && this.tileDetailRead === read) this.showTileStatus(x, y, "暂时无法读取此地详情。", true);
    }
  }

  private showSpecialCityDetail(city: SpecialCityMarker): void {
    const types = ["", "县城", "郡城", "州城", "都城"];
    const owner = city.owner_guild_id > 0 ? (city.owner_guild_name || "已被联盟占领") : "中立";
    this.marchDestination = city.locked ? null : {
      x: city.x, y: city.y, name: city.name, detail: `${types[city.city_type] || "名城"} · ${owner}`,
    };
    const elite = city.unit_name ? ` · 精锐 ${city.unit_name}` : "";
    this.detail.innerHTML = `
      <div class="world-map-detail-head">
        <strong>${types[city.city_type] ?? "名城"} · ${textForMarkup(city.name)}</strong>
        <button type="button" data-action="world-map-detail-close" class="world-map-detail-close" aria-label="关闭">×</button>
      </div>
      <p>坐标 (${city.x}, ${city.y}) · 归属：${textForMarkup(owner)}</p>
      <p>守军 ${city.garrison} · 守将 ${textForMarkup(city.hero_name || "未知")}${textForMarkup(elite)}</p>
      <p class="world-map-detail-tip">名城国战：胜利后由攻方联盟占领并解锁地域精锐。</p>
      ${city.locked
        ? `<p class="world-map-detail-tip">${textForMarkup(city.lock_reason || `需世界阶段 ${city.min_phase}`)}</p>`
        : `<button type="button" data-action="world-map-march" class="world-map-detail-btn world-map-detail-btn--primary">出征名城 (${city.x}, ${city.y})</button>`}
    `;
    this.detail.classList.remove("hidden");
  }

  private showTileStatus(x: number, y: number, message: string, retry = false): void {
    this.detail.innerHTML = `<div class="world-map-detail-head"><strong>格点 (${x}, ${y})</strong>
      <button type="button" data-action="world-map-detail-close" class="world-map-detail-close" aria-label="关闭格点详情">×</button>
    </div><p class="world-map-detail-meta" role="status">${message}</p>
    ${retry ? '<button type="button" data-action="world-map-retry-tile" class="world-map-detail-btn world-map-detail-btn--secondary">重试</button>' : ""}`;
    this.detail.classList.remove("hidden");
  }

  private isScoutingSelection(): boolean {
    const selected = this.selected;
    const viewer = this.deps.getSession()?.player.player_id;
    return !!selected && this.marches.some(march => march.owner_player_id === viewer &&
      march.purpose === SCOUT_PURPOSE && march.phase === MARCH_PHASE_MARCHING &&
      march.to_x === selected.x && march.to_y === selected.y);
  }

  private updateScoutStatus(): void {
    const status = this.detail.querySelector<HTMLElement>('[data-role="map-scout-status"]');
    if (status) status.textContent = this.isScoutingSelection() ? "侦察进行中" : "尚未侦察";
  }

  private renderBattlefieldReturn(): void {
    const status = this.detail.querySelector<HTMLElement>('[data-role="map-battle-return"]');
    if (!status) return;
    const state = this.battlefield?.return_state;
    status.hidden = !state;
    status.textContent = state === "returned" ? "本战部队已归队" : state === "returning" ? "本战部队返程中" :
      state === "no_survivors" ? "本战无人归队" : "";
    status.dataset.state = state ?? "";
  }

  private renderTileActionButton(spec: WorldMapTileActionSpec): string {
    const dataAction = worldMapActionDataAction(spec.kind);
    const purpose =
      spec.marchPurpose != null ? ` data-march-purpose="${spec.marchPurpose}"` : "";
    const className =
      spec.variant === "primary"
        ? "world-map-detail-btn world-map-detail-btn--primary"
        : "world-map-detail-btn world-map-detail-btn--secondary";
    const owned = spec.kind === "open-world-gather" ? ' data-owned-action="gather"' : "";
    return `<button type="button" class="${className}" data-action="${dataAction}"${purpose}${owned}>${spec.label}</button>`;
  }

  private showDetail(detail: TileDetail): void {
    const tile = detail.tile;
    const viewer = this.deps.getSession()?.player.player_id ?? 0;
    const owner =
      tile.owner_city_id > 0
        ? `${tile.owner_name || "未知领主"}${tile.owner_player_id === viewer ? "（己方）" : ""}`
        : "无主";
    const isCity = tile.terrain === 0;
    const site = isCity ? "" : tile.npc_kind === 1 ? "黄巾营寨" : "普通野地";
    this.marchDestination = {
      x: tile.x, y: tile.y, name: `${site || terrainLabel(tile.terrain)} · ${tile.level} 级`,
      detail: [!isCity ? terrainLabel(tile.terrain) : "", tile.province_name, owner].filter(Boolean).join(" · "),
    };
    const ownCity = tile.owner_player_id === viewer && tile.owner_city_id > 0;
    const { primary, secondary } = buildWorldMapTileActionSpecs(detail.actions ?? [], {
      ownCity,
      npcHuangjin: tile.npc_kind === 1,
    });
    const showActions = !isCity || detail.actions?.some(action => action !== "查看详情");
    const secondaryHtml = secondary
      .map((spec) => this.renderTileActionButton(spec))
      .join("");
    const recent = detail.recent_scout;
    const observed = recent?.created_at_ms ? new Date(recent.created_at_ms) : null;
    const stamp = observed?.toLocaleString("zh-CN", {
      month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
    }) ?? "";
    const observation = recent && scoutReadout(recent.detail);
    const scout = recent
      ? `<section class="world-map-scout" data-role="world-map-scout">
          <div><strong>最新侦察</strong><span>${recent.tier ? `${recent.tier} 级情报` : ""}${stamp ? ` · ${stamp}` : ""}</span></div>
          <p>${textForMarkup(observation!.summary)}</p>
          ${observation!.facts.length ? `<details><summary>查看侦察明细</summary>
            ${observation!.facts.map(fact => `<p>${textForMarkup(fact)}</p>`).join("")}</details>` : ""}
        </section>`
      : !ownCity ? '<p class="world-map-scout world-map-scout-empty" data-role="map-scout-status"></p>' : "";
    this.detail.innerHTML = `
      <div class="world-map-detail-head">
        <div><strong>${site || terrainLabel(tile.terrain)} · ${tile.level || tile.city_level || 1} 级</strong>
          <span class="world-map-detail-meta">${textForMarkup(tile.province_name || "州郡未明")} · (${tile.x}, ${tile.y})</span></div>
        <button type="button" class="world-map-detail-close" data-action="world-map-detail-close" aria-label="关闭格点详情">×</button>
      </div>
      <p class="world-map-ownership" data-role="map-tile-owner"><span>${terrainLabel(tile.terrain)}</span>
        <strong${ownCity ? ' class="is-own"' : ""}>${textForMarkup(owner)}</strong></p>
      <dl class="world-map-detail-stats">
        ${!isCity ? `<div><dt>守军规模</dt><dd>${detail.garrison_tier ? `${detail.garrison_tier} 档` : "—"}</dd></div>
        <div><dt>产量加成</dt><dd>${detail.resource_bonus_percent ?? 0}%</dd></div>` : ""}
        <div><dt>距主城</dt><dd>${detail.distance_from_capital ?? 0} 格</dd></div>
      </dl>
      ${scout}
      <p class="world-map-battle-return" data-role="map-battle-return" role="status" hidden></p>
      ${showActions ? `<div class="world-map-detail-actions">
        ${this.renderTileActionButton(primary)}
        ${secondaryHtml ? `<div class="world-map-detail-actions-secondary">${secondaryHtml}</div>` : ""}
      </div>` : ""}
    `;
    this.detail.classList.remove("hidden");
    this.updateScoutStatus();
    this.renderBattlefieldReturn();
  }

  private hideDetail(): void {
    this.tileDetailRead++;
    this.marchDestination = null;
    this.detail.classList.add("hidden");
    this.detail.innerHTML = "";
  }

  private setStatus(message: string): void {
    this.statusEl.textContent = message;
  }

  private requestRender(): void {
    if (this.renderQueued || !this.opened) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.render();
      if (worldMapMarchNeedsAnimation(this.marches, Date.now())) this.requestRender();
    });
  }

  private render(): void {
    if (!this.opened) return;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const size = this.size();
    ctx.clearRect(0, 0, size.width, size.height);
    ctx.fillStyle = "#101a14";
    ctx.fillRect(0, 0, size.width, size.height);

    const coords = this.layer.querySelector('[data-role="world-map-coords"]');
    if (coords) {
      coords.textContent = `中心 (${Math.round(this.camera.centerX)}, ${Math.round(this.camera.centerY)}) · ${this.camera.zoom}×`;
    }

    const bounds = visibleTileBounds(this.camera, size, 2);
    const minX = Math.max(0, bounds.minX);
    const minY = Math.max(0, bounds.minY);
    const maxX = Math.min(MAP_SIZE - 1, bounds.maxX);
    const maxY = Math.min(MAP_SIZE - 1, bounds.maxY);
    const halfW = 32 * this.camera.zoom;
    const halfH = 16 * this.camera.zoom;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = this.tiles.get(`${x}:${y}`);
        if (!tile) continue;
        const point = projectTile(x, y, this.camera, size);
        if (point.x < -halfW || point.x > size.width + halfW || point.y < -halfH || point.y > size.height + halfH * 3) continue;
        // The flat fill runs underneath the texture so antialiased diamond
        // edges never expose the dark canvas background between tiles.
        ctx.beginPath();
        ctx.moveTo(point.x, point.y - halfH);
        ctx.lineTo(point.x + halfW, point.y);
        ctx.lineTo(point.x, point.y + halfH);
        ctx.lineTo(point.x - halfW, point.y);
        ctx.closePath();
        ctx.fillStyle = terrainFill(tile.terrain);
        ctx.fill();
        const textured = this.drawAsset(
          ctx,
          worldTileAssetId(tile.terrain),
          point.x - halfW,
          point.y - halfH,
          halfW * 2,
          halfH * 2,
        );
        if (!textured) {
          ctx.strokeStyle = "rgba(0,0,0,0.18)";
          ctx.stroke();
        }
        if (this.selected && this.selected.x === x && this.selected.y === y) {
          ctx.beginPath();
          ctx.moveTo(point.x, point.y - halfH);
          ctx.lineTo(point.x + halfW, point.y);
          ctx.lineTo(point.x, point.y + halfH);
          ctx.lineTo(point.x - halfW, point.y);
          ctx.closePath();
          ctx.strokeStyle = "#fff3c4";
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.lineWidth = 1;
        }
        this.decorateTile(ctx, tile, point, halfW, halfH);
      }
    }

    this.drawSpecialCities(ctx, size);
    this.drawMarches(ctx, size);
  }

  private drawSpecialCities(ctx: CanvasRenderingContext2D, size: ViewportSize): void {
    if (this.specialCities.length === 0) return;
    ctx.textAlign = "center";
    for (const city of this.specialCities) {
      if (city.x < 0 || city.y < 0 || city.x >= MAP_SIZE || city.y >= MAP_SIZE) continue;
      const point = projectTile(city.x, city.y, this.camera, size);
      if (point.x < -80 || point.x > size.width + 80 || point.y < -80 || point.y > size.height + 80) continue;
      const drawn = this.drawAssetAt(ctx, worldSpecialCityLandmarkAssetId(city.city_cfg_id, city.city_type), point.x, point.y, this.camera.zoom * 0.62);
      if (!drawn) {
        ctx.fillStyle = "#e0b34a";
        ctx.beginPath();
        ctx.arc(point.x, point.y - 8, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      const label = city.locked ? `${city.name.slice(0, 5)}🔒` : city.name.slice(0, 6);
      ctx.font = "bold 11px system-ui, sans-serif";
      const width = (ctx.measureText?.(label).width ?? label.length * 8) + 10;
      ctx.fillStyle = "rgba(26,16,8,0.88)";
      ctx.fillRect(point.x - width / 2, point.y - 44, width, 15);
      ctx.fillStyle = "#ffe1a0";
      ctx.fillText(label, point.x, point.y - 33);
      if (city.owner_guild_id > 0) {
        const owner = city.owner_guild_name || "已被联盟占领";
        ctx.font = "9px system-ui, sans-serif";
        const ow = (ctx.measureText?.(owner).width ?? owner.length * 6) + 8;
        ctx.fillStyle = "rgba(60,20,18,0.88)";
        ctx.fillRect(point.x - ow / 2, point.y - 27, ow, 12);
        ctx.fillStyle = "#ffc7a8";
        ctx.fillText(owner, point.x, point.y - 18);
      }
    }
  }

  private decorateTile(
    ctx: CanvasRenderingContext2D,
    tile: Tile,
    point: { x: number; y: number },
    halfW: number,
    halfH: number,
  ): void {
    if (tile.terrain === 0 || tile.owner_city_id > 0) {
      const city = tile.terrain === 0;
      const spriteScale = this.camera.zoom * 0.5;
      const cityDrawn = city
        ? this.drawAssetAt(
            ctx,
            worldCityAssetId(tile.city_level || tile.level),
            point.x,
            point.y + halfH * 0.6,
            spriteScale,
          )
        : false;
      if (!cityDrawn) {
        ctx.strokeStyle = city ? "#ffd166" : "#9ad0f5";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y - halfH);
        ctx.lineTo(point.x + halfW, point.y);
        ctx.lineTo(point.x, point.y + halfH);
        ctx.lineTo(point.x - halfW, point.y);
        ctx.closePath();
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (!city) {
        const resource = worldResourceAssetId(tile.terrain);
        if (resource) {
          this.drawAssetAt(ctx, resource, point.x - halfW * 0.4, point.y + halfH * 0.5, spriteScale);
        }
      }
      const viewer = this.deps.getSession()?.player?.player_id ?? 0;
      this.drawAssetAt(
        ctx,
        worldFlagAssetId(tile.owner_player_id, viewer),
        point.x + halfW * 0.7,
        point.y + halfH * 0.3,
        spriteScale * (city ? 0.55 : 0.7),
      );
      const label = (tile.owner_name || (city ? "城" : "野地")).slice(0, 5);
      ctx.font = "11px system-ui, sans-serif";
      ctx.textAlign = "center";
      const width = (ctx.measureText?.(label).width ?? label.length * 7) + 8;
      ctx.fillStyle = "rgba(20,14,8,0.82)";
      ctx.fillRect(point.x - width / 2, point.y - halfH - 15, width, 14);
      ctx.fillStyle = city ? "#ffe9a8" : "#bfe4ff";
      ctx.fillText(label, point.x, point.y - halfH - 4);
      return;
    }
    if (tile.npc_kind === 1) {
      const drawn = this.drawAssetAt(
        ctx,
        "world.obj.huangjin.v1",
        point.x,
        point.y + halfH * 0.55,
        this.camera.zoom * 0.5,
      );
      if (!drawn) {
        ctx.fillStyle = "#c0392b";
        ctx.beginPath();
        ctx.moveTo(point.x, point.y - halfH - 12);
        ctx.lineTo(point.x + 6, point.y - halfH - 2);
        ctx.lineTo(point.x - 6, point.y - halfH - 2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = "#f4e6c8";
      ctx.font = "10px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("黄巾", point.x, point.y + 3);
      ctx.fillStyle = "rgba(20,16,10,0.65)";
      ctx.fillText(`Lv${tile.level}`, point.x, point.y + 14);
      return;
    }

    const session = this.deps.getSession();
    const isOwnCapital =
      session &&
      tile.x === session.cityX &&
      tile.y === session.cityY;
    if (isOwnCapital) {
      ctx.strokeStyle = "#ffe566";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(point.x, point.y - halfH);
      ctx.lineTo(point.x + halfW, point.y);
      ctx.lineTo(point.x, point.y + halfH);
      ctx.lineTo(point.x - halfW, point.y);
      ctx.closePath();
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = "rgba(255, 230, 140, 0.92)";
      ctx.font = "bold 10px system-ui, sans-serif";
      ctx.fillText("主城", point.x, point.y - halfH - 6);
    }
    const minLevelLabel =
      this.camera.zoom >= MAX_ZOOM ? 1 : this.camera.zoom >= 1.5 ? 6 : Infinity;
    const selectedHere =
      this.selected?.x === tile.x && this.selected?.y === tile.y;
    if (tile.level >= minLevelLabel || selectedHere) {
      ctx.fillStyle = tile.level >= 8 ? "#f4e6c8" : "rgba(232, 220, 200, 0.55)";
      ctx.font = "9px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`Lv${tile.level}`, point.x, point.y + halfH - 4);
    }
    if (tile.max_level > tile.level) {
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.beginPath();
      ctx.arc(point.x + halfW * 0.55, point.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Draws one registered world texture at an exact rectangle. */
  private drawAsset(
    ctx: CanvasRenderingContext2D,
    assetId: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): boolean {
    const art = this.deps.assets?.getImageForAsset(assetId);
    if (!art) return false;
    ctx.drawImage(art.img, x, y, w, h);
    return true;
  }

  /** Draws one sprite at its manifest anchor, scaled by the camera. */
  private drawAssetAt(
    ctx: CanvasRenderingContext2D,
    assetId: string,
    x: number,
    y: number,
    scale: number,
  ): boolean {
    const art = this.deps.assets?.getImageForAsset(assetId);
    if (!art) return false;
    const meta = art.meta;
    const w = meta.display_size.w * scale;
    const h = meta.display_size.h * scale;
    const ax = meta.display_size.w > 0 ? meta.anchor.x / meta.display_size.w : 0.5;
    const ay = meta.display_size.h > 0 ? meta.anchor.y / meta.display_size.h : 0.5;
    ctx.drawImage(art.img, x - w * ax, y - h * ay, w, h);
    return true;
  }

  private placeMarchButton(march: MarchLine, left: number, top: number, width: number, returning: boolean): void {
    let button = this.marchButtons.get(march.march_id);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "world-map-march-hit";
      button.dataset.action = "world-map-track-march";
      button.dataset.marchId = String(march.march_id);
      button.setAttribute("aria-pressed", String(this.trackedMarchId === march.march_id));
      this.marchTargets.append(button);
      this.marchButtons.set(march.march_id, button);
    }
    button.style.width = `${width}px`;
    button.style.transform = `translate(${left}px, ${top}px)`;
    const label = `查看${returning ? "返程" : "出征"}部队军情 · (${march.to_x}, ${march.to_y})`;
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
  }

  private drawMarches(ctx: CanvasRenderingContext2D, size: { width: number; height: number }): void {
    const clickable = new Set<number>();
    const viewer = this.deps.getSession()?.player.player_id;
    const nowMs = Date.now();
    const dashOffset = (nowMs / 40) % 16;
    ctx.save();
    ctx.lineWidth = 2;
    for (const march of this.marches) {
      const interp = marchInterpolatedTile(march, nowMs);
      const from = projectTile(interp.fromX, interp.fromY, this.camera, size);
      const to = projectTile(interp.toX, interp.toY, this.camera, size);
      const marker = projectTile(interp.x, interp.y, this.camera, size);
      const phase = march.phase ?? MARCH_PHASE_MARCHING;
      const returning = phase === MARCH_PHASE_RETURNING;
      const routeColor = returning ? "#b8ead9" : "#ffda86";
      ctx.strokeStyle = routeColor;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -dashOffset;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      if (interp.remainingSec != null) {
        ctx.strokeStyle = "#fff3c4";
        ctx.setLineDash([4, 4]);
        ctx.lineDashOffset = dashOffset;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(marker.x, marker.y);
        ctx.stroke();
      }
      this.drawAssetAt(ctx, worldMarchAssetId(phase), marker.x, marker.y + 6, this.camera.zoom * 0.52);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const angle = Math.atan2(dy, dx);
      ctx.setLineDash([]);
      ctx.fillStyle = routeColor;
      ctx.beginPath();
      ctx.moveTo(marker.x + 10 * Math.cos(angle), marker.y + 10 * Math.sin(angle));
      ctx.lineTo(marker.x + 6 * Math.cos(angle + 2.6), marker.y + 6 * Math.sin(angle + 2.6));
      ctx.lineTo(marker.x + 6 * Math.cos(angle - 2.6), marker.y + 6 * Math.sin(angle - 2.6));
      ctx.closePath();
      ctx.fill();
      if (interp.remainingSec != null) {
        const mins = Math.floor(interp.remainingSec / 60);
        const secs = interp.remainingSec % 60;
        const eta = `${mins}:${String(secs).padStart(2, "0")}`;
        ctx.font = "600 12px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        const timerWidth = Math.ceil(ctx.measureText(eta).width) + 10;
        const label = returning ? "返城" : "出征";
        const labelWidth = Math.ceil(ctx.measureText(label).width) + 10;
        const left = marker.x - timerWidth / 2 - labelWidth;
        ctx.fillStyle = "#192e2c";
        ctx.fillRect(left, marker.y + 14, timerWidth + labelWidth, 18);
        ctx.fillStyle = returning ? "#315b50" : "#813e31";
        ctx.fillRect(left, marker.y + 14, labelWidth, 18);
        ctx.fillStyle = "#fff4db";
        ctx.fillText(label, left + labelWidth / 2, marker.y + 27);
        ctx.fillText(eta, marker.x, marker.y + 27);
        if (this.deps.onTrackMarch && viewer && march.owner_player_id === viewer &&
            left < size.width && left + timerWidth + labelWidth > 0 && marker.y >= 0 && marker.y < size.height) {
          clickable.add(march.march_id);
          this.placeMarchButton(march, left, marker.y - 10, timerWidth + labelWidth, returning);
        }
      }
    }
    ctx.restore();
    for (const [id, button] of this.marchButtons) {
      if (clickable.has(id)) continue;
      button.remove();
      this.marchButtons.delete(id);
    }
  }
}
