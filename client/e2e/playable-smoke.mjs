/**
 * Playable smoke gate: boots the real client against the real Go gateway and
 * walks the first player-visible chain (server select -> demo account ->
 * main city -> world/queue panels).
 *
 * Requires: PostgreSQL + Redis + `cmd/server` on :8080 and the built client
 * served on APP_URL (default `vite preview` on :4173).
 *
 * Usage: APP_URL=http://127.0.0.1:4173 node e2e/playable-smoke.mjs
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const APP_URL = process.env.APP_URL ?? "http://127.0.0.1:4173";
const REPORT_PATH = process.env.REPORT_PATH ?? "playable-smoke-report.json";
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "playable-smoke-screenshots";

const steps = [];
const consoleErrors = [];

function record(name, detail) {
  steps.push({ name, at: new Date().toISOString(), ...detail });
  console.log(`[smoke] ${name}${detail?.detail ? ` — ${detail.detail}` : ""}`);
}

async function inspectPlayerPanels(page, shot) {
  const panels = [
    ["toggle-queue", "queue"],
    ["toggle-military", "military"],
    ["toggle-hero", "hero"],
    ["toggle-reports", "battle-report"],
    ["toggle-quest", "quest"],
    ["toggle-daily", "daily"],
    ["toggle-bag", "bag"],
    ["toggle-shop", "shop"],
    ["toggle-mail", "mail"],
    ["toggle-marches", "march"],
    ["toggle-chat", "chat"],
    ["toggle-guild", "guild"],
    ["toggle-rank", "rank"],
  ];
  const toolbar = page.locator(".main-city-toolbar");
  const more = toolbar.locator('[data-action="toggle-toolbar-more"]');
  for (const [viewport, width, height] of [["desktop", 1280, 720], ["portrait", 390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(({ width, height }) => {
      const frame = document.querySelector("#layout-frame").getBoundingClientRect();
      return Math.abs(frame.width - width) < 2 && Math.abs(frame.height - height) < 2;
    }, { width, height });
    for (const [action, name] of panels) {
      const trigger = toolbar.locator(`[data-action="${action}"]`);
      if (!(await trigger.isVisible())) await more.click();
      await trigger.click();
      const panel = page.locator(`[data-center-panel="${name}"]:visible`);
      const close = panel.locator(".product-panel-close");
      await close.waitFor();
      const inBounds = await close.evaluate((control) => {
        const box = control.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth + 1 &&
          box.top >= 0 && box.bottom <= innerHeight + 1;
      });
      assert(inBounds, `${viewport} ${name} close control is outside the viewport`);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (name === "military") {
        if (viewport === "portrait") {
          const box = await panel.boundingBox();
          assert(box && box.width > width - 24, "portrait military controls should use the available width");
        }
        const showRecruit = panel.locator('[data-action="show-recruit-view"]');
        const showMarch = panel.locator('[data-action="show-march-view"]');
        await showRecruit.click();
        assert(await panel.locator('[data-field="recruit-count"]').isVisible());
        assert(!(await panel.locator('[data-field="march-count"]').isVisible()));
        await shot(`${viewport}-recruit`);
        await showMarch.click();
        assert(await panel.locator('[data-field="march-count"]').isVisible());
        assert(!(await panel.locator('[data-field="recruit-count"]').isVisible()));
      }
      await shot(`${viewport}-${name}`);
      await close.click();
    }
  }
  record("player panels reachable", { detail: `${panels.length} panels checked on desktop and portrait` });
}

async function main() {
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  const browser = await chromium.launch(
    process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  );
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));

  try {
    await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#hud", { timeout: 30000 });
    record("client boot", { detail: "HUD mounted" });

    await page.waitForSelector(".server-list li", { timeout: 30000 });
    const serverCount = await page.locator(".server-list li").count();
    if (serverCount < 1) throw new Error("server list is empty; gateway unreachable");
    record("gateway connected", { detail: `${serverCount} server(s) listed` });

    const shot = name => page.screenshot({ path: path.join(SCREENSHOT_DIR, name + ".png") });
    await shot("server-select");
    await page.setViewportSize({ width: 390, height: 844 });
    const entry = await page.locator("#server-select-overlay").boundingBox();
    assert(entry && entry.x >= 0 && entry.y >= 0 && entry.y + entry.height <= 845);
    await shot("server-select-portrait");
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator(".server-list li button").first().click();
    await page.locator('[data-action="enter-game"]:not([disabled])').click();
    await page.waitForSelector(".main-city-toolbar", { timeout: 45000 });
    await page.waitForSelector('[data-action="open-world-map"]', { timeout: 15000 });
    record("entered main city", { detail: "toolbar mounted" });

    const hudText = (await page.locator("#hud").innerText()).trim();
    for (const bad of ["启动失败", "进服失败", "连接失败"]) {
      if (hudText.includes(bad)) throw new Error(`HUD reports failure: ${bad}`);
    }
    if (!/主城|城主府|城府/.test(hudText)) throw new Error("HUD does not show the city identity");
    await page.waitForSelector('[data-role="hud-resources"]', { timeout: 15000 });
    const resourceAmounts = await page.locator('[data-role="hud-resources"] .hud-resource-amount').count();
    if (resourceAmounts < 4) throw new Error("resource HUD is missing entries");
    record("city state rendered", {
      detail: `${resourceAmounts} resource entries · ${hudText.replace(/\s+/g, " ").slice(0, 100)}`,
    });

    await shot("city");
    await page.setViewportSize({ width: 390, height: 844 });
    const cityPlots = page.getByRole("navigation", { name: "内城建筑" });
    const cityDirectory = page.locator('[data-action="toggle-city-directory"]');
    if (await cityDirectory.isVisible()) {
      assert(!(await cityPlots.isVisible()), "building directory must start closed");
      await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
      await shot("city-portrait");
      await cityDirectory.click();
    } else {
      await shot("city-portrait");
    }
    await cityPlots.waitFor();
    assert.equal(await cityPlots.getByRole("button").count(), 16);
    await cityPlots.locator('[data-slot-key="hall"]').click();
    const building = page.locator(".building-panel:not(.hidden)");
    await building.waitFor();
    await building.locator(".product-panel-close").click();
    const switchCity = page.locator('[data-action="toggle-city-scene"]');
    await switchCity.click();
    const fields = page.getByRole("navigation", { name: "外城资源田" });
    await fields.waitFor();
    assert.equal(await fields.getByRole("button").count(), 4);
    await fields.locator('[data-slot-key="farm"] [data-role="outer-production"]').waitFor();
    await fields.locator('[data-slot-key="farm"]').click();
    await building.waitFor();
    await building.locator(".product-panel-close").click();
    await switchCity.click();
    record("portrait city buildings usable", { detail: "390 × 844, hall and farm opened" });
    const more = page.locator('[data-action="toggle-toolbar-more"]');
    await page.setViewportSize({ width: 900, height: 520 });
    await page.waitForFunction(() => {
      const { width, height } = document.querySelector("#layout-frame").getBoundingClientRect();
      return width > 890 && width < 901 && height <= 521;
    });
    const nav = page.locator(".main-city-toolbar");
    const primaryButtons = nav.locator(".toolbar-scroll-inner > button");
    for (const button of await primaryButtons.all()) {
      const box = await button.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= 901 && box.y + box.height <= 521,
        "compact navigation clipped: " + await button.innerText());
    }
    await shot("city-compact");
    await more.click();
    await page.locator('[data-role="toolbar-more-drawer"]').waitFor();
    await shot("navigation-compact");
    await page.keyboard.press("Escape");
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    record("compact navigation usable", { detail: "900 × 520, menu dismissed with Escape" });
    await page.setViewportSize({ width: 1280, height: 720 });

    await page.locator('[data-action="open-world-map"]').click();
    await page.waitForSelector('[data-role="world-map-layer"]:not(.hidden)', { timeout: 15000 });
    await page.waitForFunction(
      () => Number(document.querySelector('[data-role="world-map-status"]')?.dataset.loadedTiles) > 0,
      undefined, { timeout: 30000 },
    );
    const mapStatus = (await page.locator('[data-role="world-map-status"]').innerText()).trim();
    const mapPixel = await page.evaluate(() => {
      const canvas = document.querySelector('[data-role="world-map-canvas"]');
      const context = canvas.getContext("2d");
      const data = context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
      return [data[0], data[1], data[2]];
    });
    if (mapPixel[0] + mapPixel[1] + mapPixel[2] < 30) {
      throw new Error(`world map canvas is blank: ${mapPixel.join(",")}`);
    }
    record("world map rendered", { detail: `${mapStatus} · centre pixel ${mapPixel.join(",")}` });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "world-map.png") });
    const mapCanvas = page.locator('[data-role="world-map-canvas"]');
    const mapBox = await mapCanvas.boundingBox();
    await mapCanvas.click({ position: { x: mapBox.width / 2, y: mapBox.height / 2 } });
    const ownCity = page.locator('[data-role="world-map-detail"]');
    await ownCity.waitFor();
    assert(!(await ownCity.innerText()).includes("普通野地"));
    await ownCity.getByRole("button", { name: "返回主城" }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-role="world-map-layer"]')?.classList.contains("hidden"),
      undefined, { timeout: 10000 },
    );

    const worldBtn = page.locator('[data-action="toggle-world"]');
    if (!(await worldBtn.isVisible())) {
      await page.locator('[data-action="toggle-toolbar-more"]').click();
    }
    await worldBtn.click();
    await page.waitForSelector(".world-panel:not(.hidden)", { timeout: 15000 });
    const worldText = (await page.locator(".world-panel").innerText()).trim();
    if (!worldText) throw new Error("world panel rendered empty");
    record("world panel opened", { detail: worldText.replace(/\s+/g, " ").slice(0, 120) });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "world.png") });

    await page.locator('[data-action="toggle-queue"]').click();
    await page.waitForSelector('[data-center-panel="queue"]:not(.hidden)', { timeout: 15000 });
    record("queue panel opened");
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "main-city.png") });

    await page.locator('[data-center-panel="queue"] .product-panel-close').click();
    await inspectPlayerPanels(page, shot);
    const resources = page.locator('[data-role="hud-resources"]');
    await resources.click();
    const resourceBreakdown = page.locator('[data-role="hud-resource-sweep"]');
    await resourceBreakdown.waitFor();
    assert.equal(await resourceBreakdown.locator(".hud-resource-breakdown-row").count(), 5);
    assert(await resourceBreakdown.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), "resource details must not be clipped behind the HUD");
    await shot("portrait-resources");

    // The gateway must still be healthy after the player chain.
    const healthUrl = process.env.HEALTH_URL ?? "http://127.0.0.1:8080/healthz";
    const health = await fetch(healthUrl);
    const healthBody = await health.text();
    if (!health.ok) throw new Error(`healthz failed: ${healthBody}`);
    record("gateway healthy after chain", { detail: healthBody.trim() });

    const fatal = consoleErrors.filter((line) => !/favicon|Failed to load resource/i.test(line));
    if (fatal.length > 0) throw new Error(`console errors: ${fatal.slice(0, 3).join(" | ")}`);

    await writeFile(
      REPORT_PATH,
      JSON.stringify({ appUrl: APP_URL, startedAt: steps[0]?.at, steps, consoleErrors }, null, 2),
    );
    console.log(`[smoke] PASS — report at ${REPORT_PATH}`);
  } catch (error) {
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "failure.png") }).catch(() => {});
    await writeFile(
      REPORT_PATH,
      JSON.stringify({ appUrl: APP_URL, steps, consoleErrors, error: String(error) }, null, 2),
    );
    throw error;
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("[smoke] FAIL —", error.message);
  process.exit(1);
});
