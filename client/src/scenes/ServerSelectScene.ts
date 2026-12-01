import { GATEWAY_WS_URL } from "@/config";
import type { Scene, SceneContext } from "@/engine/SceneManager";
import { bootstrapMainCity, FIRST_CITY_REQUIRED } from "@/net/bootstrapSession";
import { serverStatusLabel, parseGameServerInfo, type GameServerRow } from "@/net/socialFormat";
import { createOverlayFocusTrap, type OverlayFocusTrap } from "@/ui/overlayFocusTrap";
import type { FirstCityKnowledge } from "@/net/firstCityKnowledge";
import { FirstCityController } from "@/net/firstCityController";
import {
  canOfferFirstCityContinue, canOfferFirstCitySubmit,
  runFirstCityContinueCommand, runFirstCityRecoverAfterSubmitTransportFailure, runFirstCitySubmitThroughTerminal,
} from "./firstCityServerSelectCommand";
import {
  canOfferFirstCityResult, runFirstCityGetResultCommand, suggestResultCommandId,
} from "./firstCityServerSelectResult";
import {
  permitsFirstCityV2Probe, runFirstCityDiscoverProbe, supportsFirstCityPersisted,
} from "./firstCityServerSelectEntry";

export function permitsExistingAccountLogin(url: string): boolean {
  try {
    const target = new URL(url);
    return !target.username && !target.password && (target.protocol === "wss:" ||
      (target.protocol === "ws:" && ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)));
  } catch { return false; }
}

const DEFAULT_LOGIN = "demo";
const DEFAULT_PASSWORD = "demo123";
const REGISTER_UNKNOWN = "注册结果尚未确认，账号可能已创建；本页不会重复注册。可重新输入凭据并明确点击登录核实。";

export class ServerSelectScene implements Scene {
  readonly name = "serverSelect";
  private hud!: HTMLElement;
  private panel!: HTMLElement;
  private landscape!: HTMLElement;
  private servers: GameServerRow[] = [];
  private selectedId = 0;
  private status = "";
  private lifecycle = 0;
  private active = false;
  private listBusy = false;
  private connected = false;
  private connectionVersion = 0;
  private listVersion = 0;
  private entering = false;
  private registrationAttempted = false;
  private registrationNotice = "";
  private registrationView = 0;
  private hudStatusEl: HTMLElement | null = null;
  private triggerBtn: HTMLButtonElement | null = null;
  private focusTrap: OverlayFocusTrap | null = null;
  private gatewayRef: SceneContext["gateway"] | null = null;
  private firstCityProbeEligible = false;
  private firstCityProbeNotice = "";
  private firstCityProbeInFlight = false;
  private firstCityController: FirstCityController | null = null;
  private firstCityKnowledge: FirstCityKnowledge | null = null;

  async enter(ctx: SceneContext, data?: unknown): Promise<void> {
    ++this.lifecycle;
    this.active = true;
    this.servers = [];
    this.selectedId = 0;
    this.listBusy = false;
    this.connected = false;
    this.gatewayRef = ctx.gateway;
    this.firstCityProbeEligible = false;
    this.firstCityProbeNotice = "";
    this.firstCityProbeInFlight = false;
    this.firstCityController = null;
    this.firstCityKnowledge = null;
    this.status = "正在连接服务器…";
    this.hud = ctx.hud;
    this.mountHudChrome();
    ctx.layoutFrame.classList.add("server-entry-frame");
    this.landscape = document.createElement("div");
    this.landscape.className = "entry-landscape";
    this.landscape.innerHTML = '<h1 class="entry-wordmark">热血三国</h1>';
    ctx.layoutFrame.prepend(this.landscape);
    this.panel = document.createElement("div");
    this.panel.className = "server-select-panel product-chrome-server";
    this.panel.id = "server-select-overlay";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-modal", "true");
    this.panel.setAttribute("aria-labelledby", "server-select-title");
    this.panel.innerHTML = `
      <div class="entry-heading">
        <h2 id="server-select-title">选择服务器</h2>
        <button type="button" class="entry-refresh" data-action="refresh-servers">刷新列表</button>
      </div>
      <ul class="server-list" data-role="server-list"></ul>
      <form data-role="existing-account" autocomplete="off">
        <label>账号 <input name="login" autocomplete="username" required></label>
        <label>密码 <input name="password" type="password" autocomplete="current-password" required></label>
        <button type="submit" data-action="login-existing" disabled>登录并进城</button>
        <div class="entry-alternatives">
          <button type="button" data-action="register-account" disabled>注册新账号</button>
          <button type="button" data-action="enter-game" disabled>进入演示账号</button>
        </div>
      </form>
      <p data-role="registration-status" role="status"></p>
      <section class="first-city-probe" data-role="first-city-probe" hidden>
        <p class="first-city-probe-hint">为你的第一座城选择名称和位置。请重新输入密码确认。</p>
        <button type="button" data-action="discover-first-city" disabled>准备建城</button>
        <p data-role="first-city-probe-status" role="status"></p>
        <div class="first-city-command" data-role="first-city-command" hidden>
          <label>城名 <input name="fc-name" maxlength="32" autocomplete="off"></label>
          <label>横坐标 <input name="fc-x" type="number" min="0" max="499" value="60" autocomplete="off"></label>
          <label>纵坐标 <input name="fc-y" type="number" min="0" max="499" value="60" autocomplete="off"></label>
          <button type="button" data-action="submit-first-city" disabled>创建首城</button>
          <button type="button" data-action="continue-first-city" disabled>继续建城</button>
          <details><summary tabindex="0">查询历史建城申请</summary><label>申请凭据 <input name="fc-command-id" maxlength="36" autocomplete="off"></label>
          <button type="button" data-action="get-first-city-result" disabled>查询建城结果</button></details>
        </div>
      </section>
      <p class="server-select-status" role="status" data-role="status"></p>
    `;
    if ((data as { fromMainCity?: boolean } | null)?.fromMainCity === true) {
      const notice = document.createElement("p");
      notice.dataset.role = "return-result-notice";
      notice.setAttribute("role", "status");
      notice.textContent = "已返回选服。已提交的操作不会撤销；未收到的结果请重新进入后核实，勿重复提交。";
      this.panel.appendChild(notice);
    }
    this.panel.classList.add("layout-overlay-center");
    ctx.layoutFrame.appendChild(this.panel);
    this.panel.addEventListener("click", (ev) => this.onClick(ev, ctx));
    this.panel.addEventListener("input", () => this.syncPanel());
    this.panel.querySelector("form")!.addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.enterGame(ctx, true);
    });
    this.triggerBtn = this.hud.querySelector<HTMLButtonElement>('[data-role="server-select-trigger"]');
    this.focusTrap = createOverlayFocusTrap({
      root: this.panel,
      trigger: this.triggerBtn,
      onClose: () => {
        this.registrationView++;
        this.clearPassword();
        this.syncPanel();
        this.syncHudTriggerExpanded();
      },
    });
    this.triggerBtn?.addEventListener("click", () => this.togglePanel());
    this.focusTrap.open();
    this.syncHudTriggerExpanded();
    this.syncPanel();
    await this.loadServers(ctx.gateway);
  }

  leave(): void {
    this.active = false;
    this.lifecycle++;
    this.registrationView++;
    this.connectionVersion++;
    this.listVersion++;
    this.connected = false;
    this.listBusy = false;
    this.focusTrap?.dispose();
    this.focusTrap = null;
    this.clearPassword();
    this.gatewayRef = null;
    this.firstCityProbeEligible = false;
    this.firstCityProbeNotice = "";
    this.firstCityProbeInFlight = false;
    this.firstCityController = null;
    this.firstCityKnowledge = null;
    this.landscape?.parentElement?.classList.remove("server-entry-frame");
    this.landscape?.remove();
    this.panel?.remove();
  }

  private clearPassword(): void {
    const input = this.panel?.querySelector<HTMLInputElement>('input[name="password"]');
    if (input) input.value = "";
  }

  private mountHudChrome(): void {
    this.hud.innerHTML = `
      <button type="button" class="hud-server-select-trigger" data-role="server-select-trigger"
        aria-controls="server-select-overlay" aria-expanded="false">选服</button>
      <span class="hud-server-select-status" data-role="server-select-hud-status"></span>
    `;
    this.hudStatusEl = this.hud.querySelector('[data-role="server-select-hud-status"]');
  }

  private setHudStatus(text: string): void {
    if (this.hudStatusEl) this.hudStatusEl.textContent = text;
    else this.hud.textContent = text;
  }

  private syncHudTriggerExpanded(): void {
    const open = this.focusTrap?.isActive() ?? !this.panel?.classList.contains("hidden");
    this.triggerBtn?.setAttribute("aria-expanded", open ? "true" : "false");
  }

  private togglePanel(): void {
    if (!this.focusTrap) return;
    if (this.focusTrap.isActive()) this.focusTrap.close();
    else this.focusTrap.open();
    this.syncHudTriggerExpanded();
  }

  private isCurrent(lifecycle: number): boolean {
    return this.active && lifecycle === this.lifecycle;
  }

  private canEnter(server: GameServerRow): boolean {
    return Number.isInteger(server.server_id) && (server.server_id ?? 0) > 0 &&
      (server.status === 1 || server.status === 2);
  }

  private connectGateway(gateway: SceneContext["gateway"], lifecycle: number): Promise<void> {
    const version = ++this.connectionVersion;
    const current = () => this.isCurrent(lifecycle) && version === this.connectionVersion;
    return new Promise((resolve, reject) => {
      const interrupted = () => {
        if (current()) {
          this.connectionVersion++;
          this.listVersion++;
          this.connected = false;
          this.listBusy = false;
          this.servers = [];
          this.selectedId = 0;
          this.status = "连接已中断，请刷新列表重试";
          this.syncPanel();
        }
        // Gateway connect may remain pending if the socket closes before open.
        reject(new Error("gateway disconnected"));
      };
      gateway.connect({ onClose: interrupted, onError: interrupted }).then(() => {
        if (current()) this.connected = true;
        resolve();
      }, reject);
    });
  }

  private async loadServers(gateway: SceneContext["gateway"]): Promise<void> {
    if (!this.active || this.listBusy) return;
    const lifecycle = this.lifecycle;
    const version = ++this.listVersion;
    const current = () => this.isCurrent(lifecycle) && version === this.listVersion;
    this.listBusy = true;
    this.status = this.connected ? "正在读取服务器列表…" : "正在连接服务器…";
    this.syncPanel();
    try {
      if (!this.connected) await this.connectGateway(gateway, lifecycle);
      if (!current()) return;
      const res = (await gateway.listGameServers(1, 50)) as { servers?: unknown[] };
      if (!current()) return;
      const raw = res.servers ?? [];
      this.servers = raw.map((s) => parseGameServerInfo(s as Parameters<typeof parseGameServerInfo>[0]));
      if (!this.servers.some(s => s.server_id === this.selectedId && this.canEnter(s))) {
        this.selectedId = this.servers.find(s => this.canEnter(s))?.server_id ?? 0;
      }
      this.status = this.servers.length ? "" : "目前没有开放的服务器。";
    } catch {
      if (!current()) return;
      this.status = "服务器连接失败，请刷新列表重试。";
      this.servers = [];
      this.selectedId = 0;
    }
    if (!current()) return;
    this.listBusy = false;
    this.syncPanel();
  }

  private syncPanel(): void {
    const ul = this.panel.querySelector('[data-role="server-list"]');
    const statusEl = this.panel.querySelector('[data-role="status"]');
    const enterBtn = this.panel.querySelector('[data-action="enter-game"]') as HTMLButtonElement | null;
    if (ul) {
      ul.innerHTML = "";
      for (const s of this.servers) {
        const li = document.createElement("li");
        const id = s.server_id ?? 0;
        const name = document.createElement("strong");
        name.textContent = s.display_name || "游戏服";
        const state = document.createElement("span");
        state.textContent = serverStatusLabel(s.status);
        const select = document.createElement("button");
        select.type = "button";
        select.disabled = !this.canEnter(s) || this.listBusy || this.entering;
        select.setAttribute("aria-pressed", String(id === this.selectedId));
        const serverInfo = document.createElement("span");
        serverInfo.append(name);
        if (s.has_player || s.online_count != null) {
          const detail = document.createElement("small");
          detail.textContent = [s.has_player ? "已有角色" : "", s.online_count != null ? `约 ${s.online_count} 人在线` : ""].filter(Boolean).join(" · ");
          serverInfo.append(detail);
        }
        select.append(serverInfo, state);
        li.append(select);
        li.dataset.serverId = String(id);
        if (id === this.selectedId && this.canEnter(s)) li.classList.add("selected");
        if (!this.canEnter(s) || this.listBusy || this.entering) li.classList.add("disabled");
        ul.appendChild(li);
      }
    }
    if (statusEl) statusEl.textContent = this.status;
    this.panel.querySelector<HTMLElement>('[data-role="registration-status"]')!.textContent = this.registrationNotice;
    if (enterBtn) enterBtn.disabled = !this.connected || this.listBusy || this.entering ||
      !this.servers.some(s => s.server_id === this.selectedId && this.canEnter(s));
    const login = this.panel.querySelector<HTMLInputElement>('input[name="login"]')!;
    const password = this.panel.querySelector<HTMLInputElement>('input[name="password"]')!;
    login.disabled = password.disabled = this.entering;
    this.panel.querySelector<HTMLButtonElement>('[data-action="login-existing"]')!.disabled =
      !!enterBtn?.disabled || !login.value.trim() || !password.value;
    this.panel.querySelector<HTMLButtonElement>('[data-action="register-account"]')!.disabled =
      this.registrationAttempted || !this.connected || this.listBusy || this.entering;
    const refreshBtn = this.panel.querySelector<HTMLButtonElement>('[data-action="refresh-servers"]');
    if (refreshBtn) refreshBtn.disabled = this.listBusy || this.entering;
    const probe = this.panel.querySelector<HTMLElement>('[data-role="first-city-probe"]');
    const probeBtn = this.panel.querySelector<HTMLButtonElement>('[data-action="discover-first-city"]');
    const probeStatus = this.panel.querySelector<HTMLElement>('[data-role="first-city-probe-status"]');
    const probeVisible = this.firstCityProbeEligible && permitsFirstCityV2Probe(GATEWAY_WS_URL);
    if (probe) probe.hidden = !probeVisible;
    if (probeStatus) probeStatus.textContent = this.firstCityProbeNotice;
    if (probeBtn) {
      probeBtn.disabled = !probeVisible || this.entering || this.firstCityProbeInFlight || this.listBusy ||
        !this.connected || !login.value.trim() || !password.value || !supportsFirstCityPersisted(this.gatewayRef);
    }
    const command = this.panel.querySelector<HTMLElement>('[data-role="first-city-command"]');
    const submitBtn = this.panel.querySelector<HTMLButtonElement>('[data-action="submit-first-city"]');
    const continueBtn = this.panel.querySelector<HTMLButtonElement>('[data-action="continue-first-city"]');
    const fcName = this.panel.querySelector<HTMLInputElement>('input[name="fc-name"]');
    if (command) command.hidden = !probeVisible || !this.firstCityKnowledge;
    const commandReady = !!this.firstCityKnowledge && !this.firstCityKnowledge.unavailable;
    if (submitBtn) {
      submitBtn.disabled = !commandReady || !canOfferFirstCitySubmit(this.firstCityKnowledge) || this.firstCityProbeInFlight ||
        this.entering || !password.value || this.listBusy;
    }
    if (continueBtn) {
      continueBtn.disabled = !commandReady || !canOfferFirstCityContinue(this.firstCityKnowledge) || this.firstCityProbeInFlight ||
        this.entering || !password.value || this.listBusy;
    }
    if (fcName && submitBtn) fcName.disabled = submitBtn.disabled && !canOfferFirstCitySubmit(this.firstCityKnowledge);
    const resultBtn = this.panel.querySelector<HTMLButtonElement>('[data-action="get-first-city-result"]');
    const fcCommandId = this.panel.querySelector<HTMLInputElement>('input[name="fc-command-id"]');
    if (this.firstCityKnowledge && fcCommandId && !fcCommandId.value.trim()) {
      fcCommandId.value = suggestResultCommandId(this.firstCityKnowledge);
    }
    if (resultBtn) {
      const id = fcCommandId?.value.trim() ?? "";
      resultBtn.disabled = !commandReady || !canOfferFirstCityResult(this.firstCityKnowledge) || this.firstCityProbeInFlight ||
        this.entering || !password.value || !id || this.listBusy;
    }
    if (fcCommandId) fcCommandId.disabled = this.entering || this.firstCityProbeInFlight;
    const hudBusy =
      /^(正在|连接)/.test(this.status) || this.status.includes("失败");
    this.setHudStatus(hudBusy ? this.status : "请选择游戏服");
  }

  private onClick(ev: Event, ctx: SceneContext): void {
    if (!this.active || this.listBusy || this.entering) return;
    const li = (ev.target as HTMLElement).closest("li[data-server-id]");
    if (li) {
      const id = Number(li.getAttribute("data-server-id"));
      if (this.servers.some(s => s.server_id === id && this.canEnter(s))) {
        const hadFocus = li.contains(document.activeElement);
        this.selectedId = id;
        this.syncPanel();
        if (hadFocus) this.panel.querySelector<HTMLButtonElement>(`li[data-server-id="${id}"] button`)?.focus();
      }
      return;
    }
    const btn = (ev.target as HTMLElement).closest("button");
    if (!btn) return;
    const action = btn.getAttribute("data-action");
    if (action === "refresh-servers") void this.loadServers(ctx.gateway);
    if (action === "enter-game") void this.enterGame(ctx);
    if (action === "register-account") void this.registerAccount(ctx);
    if (action === "discover-first-city") void this.discoverFirstCity(ctx);
    if (action === "submit-first-city") void this.submitFirstCity(ctx);
    if (action === "continue-first-city") void this.continueFirstCity(ctx);
    if (action === "get-first-city-result") void this.getFirstCityResult(ctx);
  }

  private async registerAccount(ctx: SceneContext): Promise<void> {
    if (!this.active || !this.focusTrap?.isActive() || !this.connected || this.listBusy || this.entering || this.registrationAttempted) return;
    const login = this.panel.querySelector<HTMLInputElement>('input[name="login"]')!.value.trim();
    const password = this.panel.querySelector<HTMLInputElement>('input[name="password"]')!.value;
    if (!login || !password) {
      this.registrationNotice = "请填写账号和密码，再点注册新账号。";
      this.panel.querySelector<HTMLInputElement>(login ? 'input[name="password"]' : 'input[name="login"]')?.focus();
      this.syncPanel();
      return;
    }
    this.clearPassword();
    if (!permitsExistingAccountLogin(GATEWAY_WS_URL)) {
      this.registrationNotice = "请通过安全连接注册账号。";
      this.syncPanel();
      return;
    }
    const lifecycle = this.lifecycle, view = this.registrationView;
    const generation = ctx.gateway.getSessionGeneration?.();
    this.registrationAttempted = true;
    this.registrationNotice = REGISTER_UNKNOWN;
    this.entering = true;
    this.syncPanel();
    try {
      const result = await ctx.gateway.register(login, password) as { account_id?: unknown };
      if (!this.isCurrent(lifecycle) || view !== this.registrationView || !this.connected ||
        generation !== ctx.gateway.getSessionGeneration?.()) return;
      // A valid receipt confirms creation only, never an authenticated identity.
      if (/^[1-9][0-9]*$/.test(String(result?.account_id ?? ""))) {
        this.registrationNotice = "账号已注册，请重新输入密码并登录，即可创建首城。";
      }
    } catch {
      // Even a failed response may follow a committed insert. Never retry or expose RPC errors.
    } finally {
      this.entering = false;
      if (this.active) this.syncPanel();
    }
  }

  private async discoverFirstCity(ctx: SceneContext): Promise<void> {
    if (!this.active || !this.focusTrap?.isActive() || !this.firstCityProbeEligible || !this.connected ||
      this.listBusy || this.entering || this.firstCityProbeInFlight || !permitsFirstCityV2Probe(GATEWAY_WS_URL) ||
      !supportsFirstCityPersisted(ctx.gateway)) return;
    const login = this.panel.querySelector<HTMLInputElement>('input[name="login"]')!.value.trim();
    const password = this.panel.querySelector<HTMLInputElement>('input[name="password"]')!.value;
    if (!login || !password ||
      !this.servers.some(s => s.server_id === this.selectedId && this.canEnter(s))) return;
    this.clearPassword();
    const lifecycle = this.lifecycle;
    const generation = ctx.gateway.getSessionGeneration?.();
    const inProgress = "正在读取建城进度…";
    this.firstCityProbeInFlight = true;
    this.entering = true;
    this.firstCityProbeNotice = inProgress;
    this.syncPanel();
    try {
      const result = await runFirstCityDiscoverProbe(ctx.gateway, login, password, this.selectedId, generation);
      if (!this.isCurrent(lifecycle) || generation !== ctx.gateway.getSessionGeneration?.()) {
        this.firstCityProbeNotice = "暂时无法读取建城进度，请重新查询。";
        this.status = "";
        return;
      }
      this.firstCityController = result.controller;
      this.firstCityKnowledge = result.knowledge;
      this.firstCityProbeNotice = result.message;
      this.status = "";
    } catch {
      if (!this.isCurrent(lifecycle)) return;
      this.firstCityController = null;
      this.firstCityKnowledge = null;
      this.firstCityProbeNotice = "暂时无法读取建城进度，请重新查询。";
      this.status = "";
    } finally {
      if (this.firstCityProbeNotice === inProgress) {
        this.firstCityProbeNotice = "暂时无法读取建城进度，请重新查询。";
      }
      this.firstCityProbeInFlight = false;
      this.entering = false;
      if (this.active) this.syncPanel();
    }
  }

  private async submitFirstCity(ctx: SceneContext): Promise<void> {
    await this.runFirstCityCommand(ctx, "submit");
  }

  private async continueFirstCity(ctx: SceneContext): Promise<void> {
    await this.runFirstCityCommand(ctx, "continue");
  }

  private async getFirstCityResult(ctx: SceneContext): Promise<void> {
    if (!this.active || !this.focusTrap?.isActive() || !this.firstCityProbeEligible || !this.connected ||
      this.listBusy || this.entering || this.firstCityProbeInFlight || !permitsFirstCityV2Probe(GATEWAY_WS_URL) ||
      !supportsFirstCityPersisted(ctx.gateway) || !this.firstCityController || !this.firstCityKnowledge) return;
    const login = this.panel.querySelector<HTMLInputElement>('input[name="login"]')!.value.trim();
    const password = this.panel.querySelector<HTMLInputElement>('input[name="password"]')!.value;
    const commandId = this.panel.querySelector<HTMLInputElement>('input[name="fc-command-id"]')!.value.trim();
    if (!login || !password || !commandId ||
      !this.servers.some(s => s.server_id === this.selectedId && this.canEnter(s))) return;
    if (!canOfferFirstCityResult(this.firstCityKnowledge)) return;
    this.clearPassword();
    const lifecycle = this.lifecycle;
    const generation = ctx.gateway.getSessionGeneration?.();
    const inProgress = "正在查询建城结果…";
    const failure = "暂时无法读取建城进度，请重新查询。";
    this.firstCityProbeInFlight = true;
    this.entering = true;
    this.firstCityProbeNotice = inProgress;
    this.syncPanel();
    try {
      const result = await runFirstCityGetResultCommand(ctx.gateway, this.firstCityController, this.firstCityKnowledge,
        commandId, login, password, this.selectedId, generation);
      if (!this.isCurrent(lifecycle) || generation !== ctx.gateway.getSessionGeneration?.()) {
        this.firstCityProbeNotice = failure;
        this.status = "";
        return;
      }
      this.firstCityKnowledge = result.knowledge;
      this.firstCityProbeNotice = result.message;
      this.status = "";
    } catch {
      if (!this.isCurrent(lifecycle)) return;
      this.firstCityProbeNotice = failure;
      this.status = "";
    } finally {
      if (this.firstCityProbeNotice === inProgress) this.firstCityProbeNotice = failure;
      this.firstCityProbeInFlight = false;
      this.entering = false;
      if (this.active) this.syncPanel();
    }
  }

  private async runFirstCityCommand(ctx: SceneContext, kind: "submit" | "continue"): Promise<void> {
    if (!this.active || !this.focusTrap?.isActive() || !this.firstCityProbeEligible || !this.connected ||
      this.listBusy || this.entering || this.firstCityProbeInFlight || !permitsFirstCityV2Probe(GATEWAY_WS_URL) ||
      !supportsFirstCityPersisted(ctx.gateway) || !this.firstCityController || !this.firstCityKnowledge) return;
    const login = this.panel.querySelector<HTMLInputElement>('input[name="login"]')!.value.trim();
    const password = this.panel.querySelector<HTMLInputElement>('input[name="password"]')!.value;
    if (!login || !password ||
      !this.servers.some(s => s.server_id === this.selectedId && this.canEnter(s))) return;
    if (kind === "submit" && !canOfferFirstCitySubmit(this.firstCityKnowledge)) return;
    if (kind === "continue" && !canOfferFirstCityContinue(this.firstCityKnowledge)) return;
    const lifecycle = this.lifecycle;
    const generation = ctx.gateway.getSessionGeneration?.();
    const inProgress = kind === "submit" ? "正在提交建城申请…" : "正在确认建城进度…";
    this.firstCityProbeInFlight = true;
    this.entering = true;
    this.firstCityProbeNotice = inProgress;
    this.syncPanel();
    const failure = "建城结果尚未确认，请先查询进度。";
    try {
      let result: { message: string; knowledge: FirstCityKnowledge };
      if (kind === "submit") {
        const name = this.panel.querySelector<HTMLInputElement>('input[name="fc-name"]')!.value;
        const x = Number(this.panel.querySelector<HTMLInputElement>('input[name="fc-x"]')!.value);
        const y = Number(this.panel.querySelector<HTMLInputElement>('input[name="fc-y"]')!.value);
        result = await runFirstCitySubmitThroughTerminal(ctx.gateway, this.firstCityController, this.firstCityKnowledge,
          { name, x, y }, login, password, this.selectedId, generation);
      } else {
        result = await runFirstCityContinueCommand(ctx.gateway, this.firstCityController, this.firstCityKnowledge,
          login, password, this.selectedId, generation);
      }
      if (!this.isCurrent(lifecycle) || generation !== ctx.gateway.getSessionGeneration?.()) {
        this.firstCityProbeNotice = failure;
        this.status = "";
        return;
      }
      this.firstCityKnowledge = result.knowledge;
      this.firstCityProbeNotice = result.message;
      const landed = result.knowledge.records.some(record => record.state.kind === "succeeded");
      if (landed) {
        this.clearPassword();
        await this.enterFirstCity(ctx, login, password);
        return;
      }
      this.clearPassword();
      this.status = "";
    } catch {
      if (!this.isCurrent(lifecycle)) return;
      let handled = false;
      if (kind === "submit") {
        try {
          const recovered = await runFirstCityRecoverAfterSubmitTransportFailure(
            ctx.gateway, login, password, this.selectedId, generation,
          );
          if (generation === ctx.gateway.getSessionGeneration?.()) {
            this.firstCityController = recovered.controller;
            this.firstCityKnowledge = recovered.knowledge;
            this.firstCityProbeNotice = recovered.message;
            const landed = recovered.knowledge.records.some(record => record.state.kind === "succeeded");
            if (landed) {
              this.clearPassword();
              await this.enterFirstCity(ctx, login, password);
              handled = true;
            } else {
              this.status = "";
              handled = true;
            }
          }
        } catch { /* keep failure messaging below */ }
      }
      if (!handled) {
        this.firstCityProbeNotice = failure;
        this.status = "";
      }
    } finally {
      if (this.firstCityProbeNotice === inProgress) this.firstCityProbeNotice = failure;
      this.firstCityProbeInFlight = false;
      this.entering = false;
      if (this.active) this.syncPanel();
    }
  }

  /** Enters the main city after a first-city intent reached its succeeded terminal state. */
  private async enterFirstCity(ctx: SceneContext, login: string, password: string): Promise<void> {
    const lifecycle = this.lifecycle;
    this.entering = true;
    this.status = "首城已创建，正在进入主城…";
    this.syncPanel();
    try {
      const session = await bootstrapMainCity(ctx.gateway, login, password, this.selectedId, "existing");
      if (!this.isCurrent(lifecycle) || !this.connected) return;
      await ctx.switchScene("mainCity", session);
    } catch {
      if (!this.isCurrent(lifecycle)) return;
      this.status = "首城已创建，请重新登录进入主城。";
    } finally {
      this.entering = false;
      if (this.active) this.syncPanel();
    }
  }

  private async enterGame(ctx: SceneContext, existing = false): Promise<void> {
    if (!this.active || !this.connected || this.listBusy || this.entering ||
      !this.servers.some(s => s.server_id === this.selectedId && this.canEnter(s))) return;
    const login = existing ? this.panel.querySelector<HTMLInputElement>('input[name="login"]')!.value.trim() : DEFAULT_LOGIN;
    const password = existing ? this.panel.querySelector<HTMLInputElement>('input[name="password"]')!.value : DEFAULT_PASSWORD;
    if (existing && (!login || !password)) return;
    if (existing && !permitsExistingAccountLogin(GATEWAY_WS_URL)) {
      this.clearPassword();
      this.status = "请通过安全连接登录账号。";
      this.syncPanel();
      return;
    }
    this.clearPassword();
    const lifecycle = this.lifecycle;
    const serverId = this.selectedId;
    this.entering = true;
    this.status = "正在进入主城…";
    this.syncPanel();
    try {
      const session = await bootstrapMainCity(ctx.gateway, login, password, serverId, existing ? "existing" : "demo");
      if (!this.isCurrent(lifecycle) || !this.connected) return;
      await ctx.switchScene("mainCity", session);
    } catch (e) {
      if (!this.isCurrent(lifecycle)) return;
      const message = (e as Error).message;
      const noCity = message === FIRST_CITY_REQUIRED;
      if (existing && noCity) this.firstCityProbeEligible = true;
      this.status = existing
        ? (noCity ? message : "登录未完成，请核对账号、密码、所选服或连接后重试")
        : "进入演示服失败，请稍后重试。";
      this.syncPanel();
    } finally {
      // Leaving cannot cancel an already submitted bootstrap; keep it single-flight on re-entry.
      this.entering = false;
      if (this.active) this.syncPanel();
    }
  }
}
