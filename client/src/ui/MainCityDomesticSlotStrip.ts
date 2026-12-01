import {
  buildBuildQueueSlotMatrix,
  buildQueueMatrixIndexForSlot,
} from "@/net/buildQueueMatrix";
import type { MainCitySession } from "@/net/bootstrapSession";
import { buildingBySlot } from "@/net/hudFormat";
import { citySlotsForMode, type CitySceneMode } from "@/engine/mainCitySlots";
import {
  DOMESTIC_SLOT_STRIP_CELL_CLASS,
  DOMESTIC_SLOT_STRIP_SELECTOR,
} from "@/net/domesticSlotScrollAnchor";

const STRIP_INNER_CLASS = "main-city-slot-overlay-inner";

export class MainCityDomesticSlotStrip {
  private root!: HTMLElement;
  private heading!: HTMLElement;
  private count!: HTMLElement;
  private portrait?: MediaQueryList;
  private previousMode?: CitySceneMode;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private selectedSlotKey: string | null = null;

  constructor(
    private readonly mount: HTMLElement,
    private readonly slotLabels: Record<string, string>,
    private readonly getSession: () => MainCitySession | null,
    private readonly onSlotSelect: (slotKey: string) => void,
    private readonly getMode: () => CitySceneMode = () => "inner",
  ) {}

  attach(): void {
    if (this.root?.parentNode) return;
    this.buttons.clear();
    this.root = document.createElement("div");
    this.root.className = "main-city-slot-overlay-wrap city-shortcuts";
    this.root.innerHTML = `<header class="city-directory-heading"><h2></h2><span></span></header>
      <nav class="${DOMESTIC_SLOT_STRIP_SELECTOR.slice(1)}" data-role="main-city-slot-overlay" aria-label="建筑捷径"></nav>`;
    this.heading = this.root.querySelector("h2")!;
    this.count = this.root.querySelector("header span")!;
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

  sync(): void {
    this.render();
  }

  private onLayoutChange = (): void => this.render();

  private render(): void {
    const scrollHost = this.root?.querySelector(DOMESTIC_SLOT_STRIP_SELECTOR);
    if (!(scrollHost instanceof HTMLElement)) return;
    const session = this.getSession();
    const now = Date.now();
    let cells: { slotKey: string; label: string; status: string; title: string; index: number | null; detail?: string }[];
    if (this.portrait?.matches) {
      const mode = this.getMode();
      const slots = citySlotsForMode(mode);
      let built = 0;
      cells = slots.map(slot => {
        const building = buildingBySlot(session?.buildings, slot.slot_key);
        const level = building?.level ?? 0;
        const upgrading = (building?.upgrade_finish_at_ms ?? 0) > now;
        if (level > 0) built++;
        const status = upgrading ? "upgrading" : level > 0 ? "built" : "unbuilt";
        const detail = upgrading ? (level > 0 ? `${level} 级 · 升级中` : "建造中") : level > 0 ? `${level} 级` : "未建";
        return { slotKey: slot.slot_key, label: slot.label, status, title: `${slot.label} · ${detail}`,
          detail, index: buildQueueMatrixIndexForSlot(slot.slot_key) };
      });
      cells.sort((a, b) => Number(b.slotKey === "hall") - Number(a.slotKey === "hall"));
      const title = mode === "inner" ? "内城建筑" : "外城建筑";
      if (this.heading.textContent !== title) this.heading.textContent = title;
      const count = `已建 ${built} / ${slots.length}`;
      if (this.count.textContent !== count) this.count.textContent = count;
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
      if (cell.detail !== undefined) {
        if (!btn.firstElementChild) btn.innerHTML = '<span class="city-slot-name"></span><span class="city-slot-level"></span>';
        if (btn.firstElementChild!.textContent !== cell.label) btn.firstElementChild!.textContent = cell.label;
        if (btn.lastElementChild!.textContent !== cell.detail) btn.lastElementChild!.textContent = cell.detail;
      } else if (btn.textContent !== cell.label || btn.firstElementChild) {
        btn.textContent = cell.label;
      }
      btn.classList.toggle("main-city-slot-overlay-cell-selected", this.selectedSlotKey === cell.slotKey);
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
