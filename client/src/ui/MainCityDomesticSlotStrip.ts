import {
  buildBuildQueueSlotMatrix,
  buildQueueMatrixIndexForSlot,
} from "@/net/buildQueueMatrix";
import type { MainCitySession } from "@/net/bootstrapSession";
import { buildingBySlot, formatUpgradeRemaining } from "@/net/hudFormat";
import { BUILDING_UNLOCK_HALL } from "@/net/buildingUpgradeCatalog";
import { buildingCfgIdForSlot } from "@/net/dailyQuestQueueMatch";
import { citySlotsForMode, type CitySceneMode, type MainCitySlotDef } from "@/engine/mainCitySlots";
import { upgradeProgressRatio } from "@/net/mainCitySlotUpgrade";
import {
  DOMESTIC_SLOT_STRIP_CELL_CLASS,
  DOMESTIC_SLOT_STRIP_SELECTOR,
} from "@/net/domesticSlotScrollAnchor";

const STRIP_INNER_CLASS = "main-city-slot-overlay-inner";
const OUTER_RESOURCES: Record<string, readonly ["food" | "wood" | "stone" | "iron", string]> = {
  farm: ["food", "粮食"], lumber: ["wood", "木材"], quarry: ["stone", "石料"], iron: ["iron", "铁锭"],
};
type OuterCell = {
  art?: string;
  resource: string;
  production: string;
  progress: number | null;
};
type SlotCell = {
  slotKey: string;
  label: string;
  status: string;
  title: string;
  index: number | null;
  detail?: string;
  outer?: OuterCell;
};

export class MainCityDomesticSlotStrip {
  private root!: HTMLElement;
  private heading!: HTMLElement;
  private count!: HTMLElement;
  private portrait?: MediaQueryList;
  private directoryButton!: HTMLButtonElement;
  private outerHeading!: HTMLElement;
  private courtyardDirectory = false;
  private directoryOpen = false;
  private previousMode?: CitySceneMode;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private selectedSlotKey: string | null = null;

  constructor(
    private readonly mount: HTMLElement,
    private readonly slotLabels: Record<string, string>,
    private readonly getSession: () => MainCitySession | null,
    private readonly onSlotSelect: (slotKey: string) => void,
    private readonly getMode: () => CitySceneMode = () => "inner",
    private readonly getSlotArt?: (slot: MainCitySlotDef, level: number) => string | undefined,
  ) {}

  attach(): void {
    if (this.root?.parentNode) return;
    this.buttons.clear();
    this.root = document.createElement("div");
    this.root.className = "main-city-slot-overlay-wrap city-shortcuts";
    this.root.innerHTML = `<header class="city-directory-heading"><h2></h2><span></span></header>
      <header class="outer-city-heading" data-role="outer-city-heading" hidden>
        <div>
          <h2>外城资源田</h2>
          <span data-role="outer-plot-count"></span>
          <progress data-role="outer-plot-capacity" aria-label="已建资源田"></progress>
        </div>
        <div class="outer-city-hall">
          <span data-role="outer-hall-limit"></span>
          <button type="button" data-action="outer-open-hall">查看官府</button>
        </div>
      </header>
      <button type="button" class="city-directory-toggle" data-action="toggle-city-directory" aria-expanded="false" aria-controls="city-building-directory">建筑</button>
      <nav id="city-building-directory" class="${DOMESTIC_SLOT_STRIP_SELECTOR.slice(1)}" data-role="main-city-slot-overlay" aria-label="建筑捷径"></nav>`;
    this.directoryButton = this.root.querySelector(".city-directory-toggle")!;
    this.directoryButton.addEventListener("click", () => {
      this.directoryOpen = !this.directoryOpen;
      this.render();
    });
    this.heading = this.root.querySelector("h2")!;
    this.count = this.root.querySelector(".city-directory-heading span")!;
    this.outerHeading = this.root.querySelector('[data-role="outer-city-heading"]')!;
    this.outerHeading.querySelector("button")!.addEventListener("click", () => this.onSlotSelect("hall"));
    this.portrait = window.matchMedia?.("(max-width: 740px) and (orientation: portrait)");
    this.portrait?.addEventListener("change", this.onLayoutChange);
    this.root.querySelector(DOMESTIC_SLOT_STRIP_SELECTOR)?.addEventListener("click", (ev) =>
      this.onClick(ev),
    );
    this.mount.appendChild(this.root);
    this.render();
  }

  detach(): void {
    this.portrait?.removeEventListener("change", this.onLayoutChange);
    this.root?.remove();
    this.buttons.clear();
  }

  getStripRoot(): HTMLElement {
    return this.root;
  }

  setSelectedSlotKey(slotKey: string | null): void {
    this.selectedSlotKey = slotKey?.trim() || null;
    this.render();
  }

  getSelectedSlotKey(): string | null {
    return this.selectedSlotKey;
  }

  setCourtyardDirectory(visible: boolean): void {
    if (this.courtyardDirectory === visible) return;
    this.courtyardDirectory = visible;
    this.directoryOpen = false;
    this.root.classList.toggle("city-shortcuts--courtyard", visible);
  }

  sync(): void {
    this.render();
  }

  private onLayoutChange = (): void => this.render();

  private render(): void {
    const scrollHost = this.root?.querySelector(DOMESTIC_SLOT_STRIP_SELECTOR);
    if (!(scrollHost instanceof HTMLElement)) return;
    const session = this.getSession();
    const now = Date.now();
    const mode = this.getMode();
    const outer = mode === "outer";
    const courtyardDirectory = !outer && this.courtyardDirectory;
    this.root.classList.toggle("city-shortcuts--outer", outer);
    if (this.outerHeading.hidden === outer) this.outerHeading.hidden = !outer;
    let cells: SlotCell[];
    const directoryHidden = courtyardDirectory && !this.directoryOpen;
    if (scrollHost.hidden !== directoryHidden) scrollHost.hidden = directoryHidden;
    if (this.directoryButton.hidden === courtyardDirectory) this.directoryButton.hidden = !courtyardDirectory;
    const expanded = String(this.directoryOpen);
    if (this.directoryButton.getAttribute("aria-expanded") !== expanded) {
      this.directoryButton.setAttribute("aria-expanded", expanded);
    }
    if (outer || courtyardDirectory || this.portrait?.matches) {
      const slots = citySlotsForMode(mode);
      const hallLevel = buildingBySlot(session?.buildings, "hall")?.level ?? 0;
      let built = 0;
      cells = slots.map(slot => {
        const building = buildingBySlot(session?.buildings, slot.slot_key);
        const level = building?.level ?? 0;
        const remaining = formatUpgradeRemaining(building?.upgrade_finish_at_ms, now);
        const finishing = outer && !remaining && (building?.upgrade_finish_at_ms ?? 0) > 0;
        const required = BUILDING_UNLOCK_HALL[buildingCfgIdForSlot(slot.slot_key)] ?? 0;
        const locked = hallLevel > 0 && level === 0 && hallLevel < required;
        if (level > 0) built++;
        const active = !!remaining || finishing;
        const status = active ? "upgrading" : level > 0 ? "built" : locked ? "locked" : "unbuilt";
        const detail = remaining
          ? `${level > 0 ? "升级中" : "建造中"} · ${remaining}`
          : finishing ? "等待竣工" : level > 0 ? `${level} 级` : locked ? `需官府 ${required} 级` : "可建造";
        const cell = { slotKey: slot.slot_key, label: slot.label, status, title: `${slot.label} · ${detail}`,
          detail, index: buildQueueMatrixIndexForSlot(slot.slot_key) };
        if (!outer) return cell;
        const [resourceKey, resource] = OUTER_RESOURCES[slot.slot_key];
        const rate = session?.productionRates?.[resourceKey];
        const production = rate == null ? "产量同步中" : `${rate > 0 ? "+" : ""}${rate.toLocaleString("zh-CN")} / 小时`;
        return {
          ...cell,
          title: `${cell.title} · 全城${resource} ${production}`,
          outer: {
            resource, production, art: this.getSlotArt?.(slot, level),
            progress: active && building ? upgradeProgressRatio(building, now) : null,
          },
        };
      });
      cells.sort((a, b) => Number(b.slotKey === "hall") - Number(a.slotKey === "hall"));
      const title = outer ? "外城资源田" : "内城建筑";
      if (this.heading.textContent !== title) this.heading.textContent = title;
      const count = `已建 ${built} / ${slots.length}`;
      if (this.count.textContent !== count) this.count.textContent = count;
      if (outer) this.syncOuterHeading(built, slots.length, hallLevel);
      scrollHost.setAttribute("aria-label", title);
      if (this.previousMode !== mode) scrollHost.scrollTop = 0;
      this.previousMode = mode;
    } else {
      cells = buildBuildQueueSlotMatrix(session?.buildings, session?.wallet, this.slotLabels, now).map(cell => ({
        ...cell, index: cell.matrixIndex, label: this.slotLabels[cell.slotKey] ?? cell.abbrev,
      }));
      scrollHost.setAttribute("aria-label", "建筑捷径");
      this.previousMode = undefined;
    }
    let inner = scrollHost.querySelector<HTMLElement>(`.${STRIP_INNER_CLASS}`);
    if (!inner) {
      inner = document.createElement("div");
      inner.className = STRIP_INNER_CLASS;
      scrollHost.appendChild(inner);
    }
    const liveKeys = new Set(cells.map((cell) => cell.slotKey));
    for (const [key, button] of this.buttons) {
      if (!liveKeys.has(key)) {
        button.remove();
        this.buttons.delete(key);
      }
    }
    for (const [index, cell] of cells.entries()) {
      let btn = this.buttons.get(cell.slotKey);
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = DOMESTIC_SLOT_STRIP_CELL_CLASS;
        btn.dataset.slotKey = cell.slotKey;
        this.buttons.set(cell.slotKey, btn);
      }
      // Do not move unchanged nodes: removing/reinserting a focused button blurs it.
      if (inner.children[index] !== btn) inner.insertBefore(btn, inner.children[index] ?? null);
      if (cell.index == null) delete btn.dataset.slotIndex;
      else if (btn.dataset.slotIndex !== String(cell.index)) btn.dataset.slotIndex = String(cell.index);
      if (btn.dataset.status !== cell.status) btn.dataset.status = cell.status;
      if (btn.title !== cell.title) btn.title = cell.title;
      if (btn.getAttribute("aria-label") !== cell.title) btn.setAttribute("aria-label", cell.title);
      if (cell.outer) {
        this.syncOuterCell(btn, cell);
      } else if (cell.detail !== undefined) {
        if (btn.dataset.presentation !== "directory") {
          btn.dataset.presentation = "directory";
          btn.innerHTML = '<span class="city-slot-name"></span><span class="city-slot-level"></span>';
        }
        if (btn.firstElementChild!.textContent !== cell.label) btn.firstElementChild!.textContent = cell.label;
        if (btn.lastElementChild!.textContent !== cell.detail) btn.lastElementChild!.textContent = cell.detail;
      } else if (btn.textContent !== cell.label || btn.firstElementChild) {
        delete btn.dataset.presentation;
        btn.textContent = cell.label;
      }
      btn.classList.toggle("main-city-slot-overlay-cell-selected", this.selectedSlotKey === cell.slotKey);
    }
  }

  private syncOuterHeading(built: number, slots: number, hallLevel: number): void {
    const count = this.outerHeading.querySelector('[data-role="outer-plot-count"]')!;
    setText(count, `已建 ${built} / ${slots}`);
    const meter = this.outerHeading.querySelector("progress")!;
    if (meter.max !== slots) meter.max = slots;
    if (meter.value !== built) meter.value = built;
    const limit = this.outerHeading.querySelector('[data-role="outer-hall-limit"]')!;
    setText(limit, hallLevel > 0 ? `田地等级上限 ${hallLevel} 级` : "官府 1 级开放");
  }

  private syncOuterCell(button: HTMLButtonElement, cell: SlotCell): void {
    const view = cell.outer!;
    if (button.dataset.presentation !== "resource") {
      button.dataset.presentation = "resource";
      button.innerHTML = `<span class="outer-plot-art"><img alt="" decoding="async"></span>
        <span class="outer-plot-body">
          <span class="outer-plot-name"><strong></strong><span class="city-slot-level"></span></span>
          <span class="outer-plot-output"><span></span><b data-role="outer-production"></b></span>
          <progress data-role="outer-build-progress" max="1" hidden></progress>
        </span>`;
    }
    const image = button.querySelector("img")!;
    if (image.hidden === !!view.art) image.hidden = !view.art;
    if (view.art && image.getAttribute("src") !== view.art) image.src = view.art;
    setText(button.querySelector(".outer-plot-name strong")!, cell.label);
    setText(button.querySelector(".city-slot-level")!, cell.detail ?? "");
    setText(button.querySelector(".outer-plot-output span")!, `全城${view.resource}`);
    setText(button.querySelector('[data-role="outer-production"]')!, view.production);
    const meter = button.querySelector("progress")!;
    const active = cell.status === "upgrading";
    if (meter.hidden === active) meter.hidden = !active;
    const label = `${cell.label}施工进度`;
    if (meter.getAttribute("aria-label") !== label) meter.setAttribute("aria-label", label);
    if (view.progress === null) {
      if (meter.hasAttribute("value")) meter.removeAttribute("value");
    } else if (!meter.hasAttribute("value") || meter.value !== view.progress) {
      meter.value = view.progress;
    }
  }

  private onClick(ev: Event): void {
    if (!(ev.target instanceof Element)) return;
    const btn = ev.target.closest<HTMLButtonElement>(
      `.${DOMESTIC_SLOT_STRIP_CELL_CLASS}`,
    );
    if (!btn || btn.disabled || !this.root.contains(btn)) return;
    const slotKey = btn.dataset.slotKey?.trim();
    if (!slotKey) return;
    this.selectedSlotKey = slotKey;
    this.render();
    this.onSlotSelect(slotKey);
  }

  /** 读取当前选中槽在矩阵中的 index（供 session 写入）。 */
  selectedMatrixIndex(): number | null {
    if (!this.selectedSlotKey) return null;
    return buildQueueMatrixIndexForSlot(this.selectedSlotKey);
  }
}

function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
