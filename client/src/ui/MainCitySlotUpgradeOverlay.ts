import { BUILDING_UNLOCK_HALL, buildingNamesUnlockedAtHallLevel } from "@/net/buildingUpgradeCatalog";
import { buildingCfgIdForSlot } from "@/net/dailyQuestQueueMatch";
import { LAYOUT_FRAME, MAIN_CITY_SLOTS, type MainCitySlotDef } from "@/engine/mainCitySlots";
import type { CityBuilding } from "@/net/bootstrapSession";
import { buildingBySlot } from "@/net/hudFormat";
import { QUEUE_BUILD_SLOT_MUTUAL_HIGHLIGHT_CLASS } from "@/net/buildQueueComplete";
import {
  formatSlotOverlayLabel,
  formatUpgradeRemainingAbbrev,
  upgradeProgressRatio,
} from "@/net/mainCitySlotUpgrade";

const LAYER_CLASS = "main-city-slot-upgrade-layer";
const TAG_CLASS = "main-city-slot-upgrade-tag";

const COURTYARD_PLOTS = [
  { key: "hall", name: "官府", art: "starter-hall.webp" },
  { key: "academy", name: "书院", art: "courtyard-academy.webp" },
  { key: "barracks", name: "军营", art: "courtyard-barracks.webp" },
  { key: "inn", name: "客栈", art: "courtyard-inn.webp" },
  { key: "wall", name: "城墙", art: "courtyard-wall.webp" },
] as const;

type CourtyardPlot = {
  root: HTMLElement;
  button: HTMLButtonElement;
  image: HTMLImageElement;
  level: HTMLElement;
  detail: HTMLElement;
  progress: HTMLProgressElement;
  art: string;
  unlockLevel: number;
};

export class MainCitySlotUpgradeOverlay {
  private layer: HTMLElement | undefined;
  private courtyardSites?: HTMLElement;
  private courtyardVisible = false;
  private readonly courtyardPlots = new Map<string, CourtyardPlot>();
  private readonly tags = new Map<string, HTMLElement>();
  private mutualHighlightSlotKey: string | null = null;
  private slots: MainCitySlotDef[] = MAIN_CITY_SLOTS;

  constructor(private readonly mount: HTMLElement) {}

  /** Restricts overlay tags to the active city scene (inner or outer). */
  setSlots(slots: MainCitySlotDef[]): void {
    this.slots = slots;
    for (const [key, tag] of this.tags) {
      if (!slots.some((slot) => slot.slot_key === key)) {
        tag.remove();
        this.tags.delete(key);
      }
    }
  }

  getOverlayLayer(): HTMLElement | undefined {
    return this.layer;
  }

  setMutualHighlightSlot(slotKey: string | null): void {
    this.mutualHighlightSlotKey = slotKey?.trim() || null;
    for (const [key, tag] of this.tags) {
      tag.classList.toggle(QUEUE_BUILD_SLOT_MUTUAL_HIGHLIGHT_CLASS, key === this.mutualHighlightSlotKey);
    }
    for (const [key, plot] of this.courtyardPlots) {
      plot.root.classList.toggle(QUEUE_BUILD_SLOT_MUTUAL_HIGHLIGHT_CLASS, key === this.mutualHighlightSlotKey);
    }
  }

  attach(onPlotSelect?: (slotKey: string) => void): void {
    if (this.layer?.parentNode) return;
    this.tags.clear();
    this.layer = document.createElement("div");
    this.layer.className = LAYER_CLASS;
    this.mount.insertBefore(this.layer, this.mount.firstChild?.nextSibling ?? null);
    if (!onPlotSelect) return;

    this.courtyardSites = document.createElement("div");
    this.courtyardSites.className = "city-courtyard-sites";
    this.courtyardSites.setAttribute("role", "group");
    this.courtyardSites.setAttribute("aria-label", "城内建筑");
    this.courtyardSites.hidden = true;
    for (const spec of COURTYARD_PLOTS) {
      const isHall = spec.key === "hall";
      const root = document.createElement("div");
      root.className = isHall ? "city-courtyard-hall" : "courtyard-site";
      root.dataset.slotKey = spec.key;
      root.hidden = true;
      root.innerHTML = `<button type="button" data-action="open-courtyard-${spec.key}">
        <img alt="" decoding="async" hidden>
        <span class="${isHall ? "courtyard-hall-sign" : "courtyard-site-sign"}">
          <strong>${spec.name}</strong><span data-role="courtyard-${spec.key}-level"></span>
          <span data-role="courtyard-${spec.key}-detail" hidden></span>
          <progress data-role="courtyard-${spec.key}-progress" aria-label="${spec.name}施工进度" max="1" hidden></progress>
        </span>
      </button>`;
      const button = root.querySelector("button")!;
      button.addEventListener("click", () => onPlotSelect(spec.key));
      this.courtyardPlots.set(spec.key, {
        root,
        button,
        image: root.querySelector("img")!,
        level: root.querySelector(`[data-role="courtyard-${spec.key}-level"]`)!,
        detail: root.querySelector(`[data-role="courtyard-${spec.key}-detail"]`)!,
        progress: root.querySelector("progress")!,
        art: `${import.meta.env.BASE_URL}assets/art/v1/textures/1x/maincity/${spec.art}`,
        unlockLevel: BUILDING_UNLOCK_HALL[buildingCfgIdForSlot(spec.key)] ?? 0,
      });
      (isHall ? this.layer : this.courtyardSites).appendChild(root);
    }
    this.layer.appendChild(this.courtyardSites);
  }

  detach(): void {
    this.layer?.remove();
    this.layer = undefined;
    this.courtyardSites = undefined;
    this.courtyardPlots.clear();
    this.courtyardVisible = false;
    this.tags.clear();
  }

  setCourtyardView(visible: boolean): void {
    if (this.courtyardVisible === visible) return;
    this.courtyardVisible = visible;
    if (!visible) {
      if (this.courtyardSites) this.courtyardSites.hidden = true;
      for (const plot of this.courtyardPlots.values()) plot.root.hidden = true;
    } else {
      for (const tag of this.tags.values()) tag.remove();
      this.tags.clear();
    }
  }

  getCourtyardTrigger(slotKey: string): HTMLButtonElement | undefined {
    const plot = this.courtyardPlots.get(slotKey);
    return this.courtyardVisible && plot && !plot.root.hidden ? plot.button : undefined;
  }

  sync(buildings: CityBuilding[] | undefined, nowMs = Date.now()): void {
    if (!this.layer) return;
    if (this.courtyardVisible) {
      this.syncCourtyardPlots(buildings, nowMs);
      return;
    }
    for (const slot of this.slots) {
      const building = buildingBySlot(buildings, slot.slot_key);
      const finish = building?.upgrade_finish_at_ms ?? 0;
      if (!building || finish <= nowMs) {
        const stale = this.tags.get(slot.slot_key);
        if (stale) {
          stale.remove();
          this.tags.delete(slot.slot_key);
        }
        continue;
      }
      const ratio = upgradeProgressRatio(building, nowMs);
      const label = formatSlotOverlayLabel(building, nowMs);
      let tag = this.tags.get(slot.slot_key);
      if (!tag) {
        tag = this.buildTag(slot);
        this.tags.set(slot.slot_key, tag);
        this.layer.appendChild(tag);
      }
      const time = tag.querySelector<HTMLElement>(".main-city-slot-upgrade-time")!;
      if (time.textContent !== label) time.textContent = label;
      let bar = tag.querySelector<HTMLElement>(".main-city-slot-upgrade-bar");
      if (ratio == null) {
        bar?.remove();
      } else {
        if (!bar) {
          bar = document.createElement("div");
          bar.className = "main-city-slot-upgrade-bar";
          const fill = document.createElement("div");
          fill.className = "main-city-slot-upgrade-bar-fill";
          bar.appendChild(fill);
          tag.appendChild(bar);
        }
        const fill = bar.firstElementChild as HTMLElement;
        const width = `${Math.round(ratio * 100)}%`;
        if (fill.style.width !== width) fill.style.width = width;
      }
    }
    this.setMutualHighlightSlot(this.mutualHighlightSlotKey);
  }

  private syncCourtyardPlots(buildings: CityBuilding[] | undefined, nowMs: number): void {
    const hallLevel = buildingBySlot(buildings, "hall")?.level ?? 0;
    const occupied = new Set(buildings
      ?.filter(building => (building.level ?? 0) > 0 || (building.upgrade_finish_at_ms ?? 0) > 0)
      .map(building => building.building_cfg_id ?? buildingCfgIdForSlot(building.slot_key ?? "")));
    let hasVisibleSite = false;
    for (const [key, plot] of this.courtyardPlots) {
      const building = buildingBySlot(buildings, key);
      const level = building?.level ?? 0;
      // An existing building or active job stays visible even after a hall downgrade.
      const constructing = (building?.upgrade_finish_at_ms ?? 0) > 0;
      const visible = level > 0 || constructing || hallLevel >= plot.unlockLevel;
      if (plot.root.hidden === visible) plot.root.hidden = !visible;
      if (!visible) continue;

      const isHall = key === "hall";
      hasVisibleSite ||= !isHall;
      const state = constructing ? "constructing" : level > 0 ? "built" : "available";
      if (plot.root.dataset.state !== state) plot.root.dataset.state = state;
      if (level > 0) {
        if (!plot.image.hasAttribute("src")) plot.image.src = plot.art;
        if (plot.image.hidden) plot.image.hidden = false;
      } else if (!plot.image.hidden) {
        plot.image.hidden = true;
      }

      const levelText = constructing && level > 0 ? `${level} → ${level + 1} 级`
        : level > 0 ? `${level} 级` : constructing ? "" : "可建造";
      if (plot.level.textContent !== levelText) plot.level.textContent = levelText;

      const remaining = formatUpgradeRemainingAbbrev(building?.upgrade_finish_at_ms, nowMs);
      const unlocks = isHall && level > 1 ? buildingNamesUnlockedAtHallLevel(level, occupied) : [];
      const detailText = constructing
        ? remaining ? `${level > 0 ? "升级中" : "建造中"} · ${remaining}` : "正在确认完工"
        : unlocks.length ? `可建${unlocks.join("、")}` : "";
      if (plot.detail.textContent !== detailText) plot.detail.textContent = detailText;
      if (plot.detail.hidden === Boolean(detailText)) plot.detail.hidden = !detailText;

      const ratio = building && constructing ? upgradeProgressRatio(building, nowMs) : null;
      const hideProgress = ratio == null;
      if (plot.progress.hidden !== hideProgress) plot.progress.hidden = hideProgress;
      if (ratio != null && plot.progress.value !== ratio) plot.progress.value = ratio;
    }
    if (this.courtyardSites?.hidden === hasVisibleSite) this.courtyardSites.hidden = !hasVisibleSite;
  }

  private buildTag(slot: MainCitySlotDef): HTMLElement {
    const el = document.createElement("div");
    el.className = TAG_CLASS;
    el.setAttribute("aria-hidden", "true");
    if (
      this.mutualHighlightSlotKey &&
      slot.slot_key === this.mutualHighlightSlotKey
    ) {
      el.classList.add(QUEUE_BUILD_SLOT_MUTUAL_HIGHLIGHT_CLASS);
    }
    el.dataset.slotKey = slot.slot_key;
    const { display } = slot;
    el.style.left = `${(display.x / LAYOUT_FRAME.w) * 100}%`;
    el.style.top = `${(display.y / LAYOUT_FRAME.h) * 100}%`;
    el.style.width = `${(display.w / LAYOUT_FRAME.w) * 100}%`;

    const time = document.createElement("span");
    time.className = "main-city-slot-upgrade-time";

    el.appendChild(time);
    return el;
  }
}
