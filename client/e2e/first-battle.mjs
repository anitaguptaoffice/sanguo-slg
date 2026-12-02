/** Run against the built client and its disposable PostgreSQL 17 game database.
 * APP_URL, DATABASE_URL, and optional PSQL_PATH, CHROMIUM_PATH, SCREENSHOT_DIR.
 * Set OUTER_ONLY=1 to verify the resource plots and their construction progress.
 * Only the new player's recruit clock is advanced. The march runs on the game clock.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const url = process.env.APP_URL ?? "http://127.0.0.1:4173";
const out = path.join(process.env.SCREENSHOT_DIR ?? "playable-smoke-screenshots", "first-battle");
const login = "battle_" + randomUUID().replaceAll("-", "").slice(0, 16);
const password = randomUUID();
const evidence = { login, steps: [] };
const troopCount = 140;

function sql(query, params = {}) {
  assert(process.env.DATABASE_URL, "DATABASE_URL must point to the disposable game database");
  const args = ["-X", "-qAt", "-w", "-d", process.env.DATABASE_URL, "-v", "ON_ERROR_STOP=1"];
  for (const [key, value] of Object.entries(params)) args.push("-v", key + "=" + value);
  const result = spawnSync(process.env.PSQL_PATH ?? "psql", args, {
    input: query, encoding: "utf8", timeout: 15000,
  });
  if (result.error || result.status !== 0) throw new Error("psql: " + (result.error?.message ?? result.stderr));
  return result.stdout.trim();
}

async function until(description, check, timeout = 20000) {
  const stop = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(250);
  } while (Date.now() < stop);
  throw new Error("Timed out waiting for " + description);
}

function step(name, detail = {}) {
  evidence.steps.push({ name, ...detail });
  console.log("[first battle]", name, JSON.stringify(detail));
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const action = name => page.locator('[data-action="' + name + '"]');
const field = name => page.locator('[data-field="' + name + '"]');
const role = name => page.locator('[data-role="' + name + '"]');
const shot = name => page.screenshot({ path: path.join(out, name + ".png") });
const passwordInput = page.locator('input[name="password"]');

async function chooseServer() {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator('li[data-server-id="1"]').click();
  await page.locator('input[name="login"]').fill(login);
  await passwordInput.fill(password);
}

async function toolbar(name) {
  const button = page.locator('.main-city-toolbar [data-action="' + name + '"]');
  if (!await button.isVisible()) {
    const activeClose = page.locator('[data-center-panel]:visible .product-panel-close:visible').first();
    if (await activeClose.isVisible()) await activeClose.click();
  }
  if (!await button.isVisible()) await action("toggle-toolbar-more").click();
  await button.click();
}

async function openMap() {
  await toolbar("open-world-map");
  await role("world-map-layer").waitFor({ state: "visible" });
  await until("populated world viewport", async () => Number(await role("world-map-status").getAttribute("data-loaded-tiles")) > 0);
}

async function enterFirstCity(home) {
  await chooseServer();
  await action("register-account").click();
  await role("registration-status").filter({ hasText: "账号已注册" }).waitFor();
  await passwordInput.fill(password);
  await action("login-existing").click();
  await role("first-city-probe").waitFor();
  await passwordInput.fill(password);
  await action("discover-first-city").click();
  await role("first-city-command").waitFor();
  await page.locator('input[name="fc-name"]').fill("首战城");
  await page.locator('input[name="fc-x"]').fill(String(home.x));
  await page.locator('input[name="fc-y"]').fill(String(home.y));
  await passwordInput.fill(password);
  await action("submit-first-city").click();
  await page.locator(".main-city-toolbar").waitFor();
}

async function inspectFirstCityPanels() {
  await page.setViewportSize({ width: 390, height: 844 });
  await toolbar("toggle-shop");
  const shelf = page.locator('[data-center-panel="shop"]');
  const product = shelf.locator("li[data-offer-id] label").first();
  const icon = product.locator("img");
  await icon.waitFor();
  await icon.evaluate(img => img.decode());
  assert.match(await icon.getAttribute("src"), /\/items\/2001\.png$/);
  assert(await product.getByRole("radio").isChecked());
  assert.match(await product.innerText(), /谷袋/);
  await shot("shop");
  await shelf.locator(".product-panel-close").click();

  await toolbar("toggle-quest");
  const journal = page.locator('[data-center-panel="quest"]');
  const firstQuest = journal.locator('li[data-quest-id="1001"]');
  await firstQuest.waitFor();
  const journalText = await journal.innerText();
  assert.match(journalText, /官府|治所/);
  assert.doesNotMatch(journalText, /tutorial_|建筑#|#1001|任务\s*ID/i);
  await shot("quests");
  await journal.locator(".product-panel-close").click();

  await page.getByRole("navigation", { name: "内城建筑" }).locator('[data-slot-key="academy"]').click();
  const technics = role("technic-select");
  await until("the academy catalog", async () => (await technics.locator("option").count()) === 28);
  assert.equal(await technics.locator("option:disabled").count(), 0);
  const first = await role("technic-detail").innerText();
  await technics.selectOption({ index: 1 });
  assert.notEqual(await role("technic-detail").innerText(), first);
  assert(await action("research-technic").isDisabled());
  await shot("academy");
  await page.locator(".building-panel:visible .product-panel-close").click();

  await toolbar("toggle-hero");
  const roster = page.locator('[data-center-panel="hero"]');
  const monarch = roster.locator('li[data-hero-id][data-template-cfg-id="9900"]');
  const avatar = monarch.locator('[data-role="hero-list-avatar"]');
  await avatar.waitFor();
  assert.equal(await monarch.count(), 1);
  await avatar.evaluate(img => img.decode());
  assert.match(await avatar.getAttribute("src"), /\/avatar\/9900\.png$/);
  await monarch.click();
  const bust = roster.locator('[data-role="hero-detail-bust"]');
  await bust.waitFor();
  await bust.evaluate(img => img.decode());
  assert.match(await bust.getAttribute("src"), /\/bust\/9900\.png$/);
  await bust.scrollIntoViewIfNeeded();
  await shot("monarch");
  await roster.locator(".product-panel-close").click();
  await page.setViewportSize({ width: 1600, height: 900 });
  step("first-city panels", { catalog: 28, shopItem: 2001, monarchTemplate: 9900 });
}

async function verifyOuterCity(player) {
  const directory = page.getByRole("navigation", { name: "外城资源田" });
  const plot = slot => directory.locator('[data-slot-key="' + slot + '"]');
  const production = slot => plot(slot).locator('[data-role="outer-production"]');
  const readRate = async slot => Number((await production(slot).innerText()).match(/[+-]?[\d,]+/)?.[0]?.replaceAll(",", ""));
  const capacity = () => role("outer-plot-capacity").evaluate(el => [el.value, el.max]);
  const openOuter = async () => {
    await action("toggle-city-scene").click();
    await directory.waitFor();
  };
  const building = page.locator('[data-center-panel="building"]');
  await openOuter();
  assert.equal(await directory.locator("button").count(), 4);
  assert.deepEqual(await capacity(), [1, 4]);
  assert.equal(await role("outer-hall-limit").innerText(), "田地等级上限 1 级");
  const images = await directory.locator("img").all();
  await Promise.all(images.map(image => image.evaluate(img => img.decode())));
  const initialFoodRate = await readRate("farm");
  assert(initialFoodRate > 0);
  assert.equal(await readRate("lumber"), 0);
  await shot("outer-desktop");

  await action("outer-open-hall").click();
  await role("build-title").filter({ hasText: "官府" }).waitFor();
  await building.locator(".product-panel-close").click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => Math.abs(document.querySelector("#layout-frame").getBoundingClientRect().width - innerWidth) < 1);
  for (const tile of await directory.locator("button").all()) {
    const bounds = await tile.boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 390, JSON.stringify(bounds));
  }
  giveBuildSpeedups(player, 1);
  await plot("lumber").click();
  await role("build-title").filter({ hasText: "伐木场" }).waitFor();
  await action("confirm-upgrade").click();
  await role("build-preview").filter({ hasText: "升级进行中" }).waitFor();
  await building.locator(".product-panel-close").click();
  const progress = plot("lumber").locator("progress");
  await progress.waitFor();
  const initialProgress = await progress.evaluate(el => el.value);
  assert(initialProgress >= 0 && initialProgress < 0.3);
  const [start, finish] = sql(`SELECT floor(extract(epoch FROM start_at)*1000)::bigint,
    floor(extract(epoch FROM finish_at)*1000)::bigint FROM work_queue
    WHERE server_id=1 AND player_id=:'player' AND queue_type=1 AND status=1 AND payload->>'slot'='lumber'`,
    { player }).split("|").map(Number);
  assert(start > 0 && finish > start);
  await page.clock.setFixedTime(start + Math.floor((finish - start) / 2));
  await chooseServer();
  await action("login-existing").click();
  await openOuter();
  await progress.waitFor();
  const reloadedProgress = await progress.evaluate(el => el.value);
  assert(Math.abs(reloadedProgress - 0.5) < 0.02);
  await shot("outer-construction-mobile");

  await openSpeedupBag();
  await plot("lumber").click();
  const queue = page.locator('[data-center-panel="queue"]:visible');
  await queue.locator("#queue-build-row-lumber").waitFor();
  await queue.locator('#queue-build-row-lumber [data-action="speedup-build"]:enabled').click();
  await queue.locator("#queue-build-row-lumber").waitFor({ state: "detached" });
  await queue.locator(".product-panel-close").click();
  await until("built lumber plot and its real production", async () => await plot("lumber").getAttribute("data-status") === "built" && await readRate("lumber") > 0);
  assert.deepEqual(await capacity(), [2, 4]);
  assert(await progress.isHidden());
  await shot("outer-complete-mobile");
  step("outer-city production updates and construction survives login", {
    initialFoodRate, woodRate: await readRate("lumber"),
    progress: reloadedProgress, plots: await capacity(),
  });
}

function giveBuildSpeedups(player, count) {
  sql(`INSERT INTO player_item (server_id,player_id,item_cfg_id,quantity)
       VALUES (1, :'player', 2003, :'count')
       ON CONFLICT (server_id,player_id,item_cfg_id) DO UPDATE SET quantity = player_item.quantity + EXCLUDED.quantity`,
    { player, count });
}

async function openSpeedupBag() {
  await toolbar("toggle-bag");
  const bag = page.locator('[data-center-panel="bag"]');
  await bag.locator('li[data-item-cfg-id="2003"]').waitFor();
  await bag.locator(".product-panel-close").click();
}

async function recruit(player) {
  await toolbar("toggle-hero");
  await field("template-select").selectOption("1035");
  await action("recruit-hero").click();
  const hero = await until("the recruited general", () => sql(
    "SELECT hero_id FROM player_hero WHERE server_id=1 AND player_id=:'player' AND template_cfg_id=1035", { player }));
  step("recruited general", { hero });
  await toolbar("toggle-military");
  await field("unit").selectOption("1");
  await field("recruit-count").fill(String(troopCount));
  await action("recruit").click();
  const queue = await until("the real recruit receipt", () => sql(
    "SELECT r.queue_id FROM mil_recruit_receipt r JOIN mil_recruit_origin o USING(server_id,queue_id) WHERE r.server_id=1 AND o.player_id=:'player' AND r.unit_cfg_id=1 AND r.count=:'count'", { player, count: troopCount }));
  // Move the receipt and queue together, retaining the original cost and duration.
  const completedClock = sql(`
    WITH shifted AS (
      UPDATE mil_recruit_receipt r SET accepted_at=accepted_at-interval '2 days',
        initial_start_at=initial_start_at-interval '2 days', initial_finish_at=initial_finish_at-interval '2 days'
      FROM mil_recruit_origin o WHERE (r.server_id,r.queue_id)=(o.server_id,o.queue_id)
        AND r.server_id=1 AND o.player_id=:'player' AND r.queue_id=:'queue'
      RETURNING r.initial_start_at, r.initial_finish_at
    )
    UPDATE work_queue SET start_at=shifted.initial_start_at, finish_at=shifted.initial_finish_at
      FROM shifted WHERE server_id=1 AND player_id=:'player' AND queue_id=:'queue' AND status=1
      RETURNING queue_id;`, { player, queue });
  assert.equal(completedClock, queue);
  await until("scheduler credit for the new troops", () => sql(
    "SELECT queue_id FROM work_queue WHERE server_id=1 AND player_id=:'player' AND queue_id=:'queue' AND status=2", { player, queue }));
  step("trained troops", { queue, count: troopCount });
  return hero;
}

// Observe the actual draw calls. Record only timer labels drawn on the world
// canvas; reading the model here would also pass when the marker never renders.
async function observeCanvas() {
  await page.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.fillText;
    window.battleSmokeFrames = [];
    let phaseLabel;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...rest) {
      if (this.canvas.dataset.role === "world-map-canvas" && (text === "出征" || text === "返城")) phaseLabel = text;
      if (this.canvas.dataset.role === "world-map-canvas" && /^\d+:\d{2}$/.test(text)) {
        const frames = window.battleSmokeFrames;
        if (frames.length > 200) frames.shift();
        frames.push({ x: x - this.canvas.clientWidth / 2, y: y - this.canvas.clientHeight / 2,
          eta: text, phaseLabel, at: Date.now() });
      }
      return original.call(this, text, x, y, ...rest);
    };
  });
}

async function verifyMovement(direction, start, end) {
  await page.evaluate(() => { window.battleSmokeFrames.length = 0; });
  const frames = await until(direction > 0 ? "outbound map motion" : "homebound map motion", () =>
    page.evaluate(({ sign, start, end }) => {
      // An eastward cell projects to (+32,+16) at 1x. The ETA stays centred
      // horizontally on its army, with a vertical offset for readability.
      const frames = window.battleSmokeFrames.filter(frame => {
        const [minutes, seconds] = frame.eta.split(":").map(Number);
        const fraction = Math.min(1, Math.max(0, (frame.at - start) / (end - start)));
        const progress = sign > 0 ? fraction : 1 - fraction;
        return frame.phaseLabel === (sign > 0 ? "出征" : "返城")
          && Math.abs(minutes * 60 + seconds - Math.ceil((end - frame.at) / 1000)) <= 1
          && Math.abs(frame.x - 32 * progress) < 1;
      });
      const first = frames[0], last = frames.at(-1);
      if (first && last && sign * (last.x - first.x) > 0.2 && sign * (last.y - first.y) > 0.1 &&
          Math.abs((last.x - first.x) / 2 - (last.y - first.y)) < 0.5 && first.eta !== last.eta)
        return [first, last];
    }, { sign: direction, start, end }));
  const name = direction > 0 ? "outbound" : "return";
  step(name + " map motion", { start, end, frames });
  await shot(name);
}

async function openReport(id) {
  await toolbar("toggle-reports");
  const row = role("report-list").locator('li[data-report-id="' + id + '"]');
  await row.click({ position: { x: 4, y: 4 } });
  await role("replay-caption").filter({ hasText: /第\s*\d+\s*回合/ }).waitFor();
  return role("replay-caption").innerText();
}

try {
  await mkdir(out, { recursive: true });
  // Choose a buildable site beside an untouched level-one tile on this shard.
  const location = sql(`
    SELECT c.x,c.y FROM map_cell c JOIN map_cell t ON t.server_id=c.server_id AND t.x=c.x+1 AND t.y=c.y
    WHERE c.server_id=1 AND c.terrain=1 AND coalesce(c.resource_type,0)=0 AND c.owner_city_id IS NULL AND c.x BETWEEN 20 AND 480 AND c.y BETWEEN 20 AND 480
      AND t.terrain=1 AND t.level=1 AND t.owner_city_id IS NULL AND t.npc_kind=0 AND t.garrison_json IS NULL
      AND NOT EXISTS (SELECT 1 FROM player_city p WHERE p.server_id=1 AND p.x IN(c.x,t.x) AND p.y=c.y)
      AND NOT EXISTS (SELECT 1 FROM cfg_special_city s WHERE s.x IN(c.x,t.x) AND s.y=c.y)
      AND NOT EXISTS (SELECT 1 FROM march_order m WHERE m.server_id=1 AND m.status IN(1,3)
        AND abs(m.from_x-c.x)<60 AND abs(m.from_y-c.y)<60)
    ORDER BY abs(c.x-60)+abs(c.y-60),c.x,c.y LIMIT 1;`);
  assert(location, "no free city and adjacent level-one wild tile");
  const [x, y] = location.split("|").map(Number);
  await enterFirstCity({ x, y });
  const player = sql("SELECT p.player_id FROM player p JOIN account a USING(account_id) WHERE p.server_id=1 AND a.login_name=:'login'", { login });
  assert(player);
  step("registered, logged in and founded first city", { player, x, y });
  if (process.env.OUTER_ONLY === "1") {
    await verifyOuterCity(player);
  } else {
    await inspectFirstCityPanels();
    const hero = await recruit(player);
    await observeCanvas();
    await openMap();
    await field("jump-x").fill(String(x + 1));
    await field("jump-y").fill(String(y));
    await action("world-map-jump").click();
    const canvas = role("world-map-canvas");
    const box = await canvas.boundingBox();
    await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
    const detail = role("world-map-detail");
    await detail.filter({ hasText: "普通野地" }).waitFor();
    assert((await detail.innerText()).includes("(" + (x+1) + ", " + y + ")"));
    await detail.locator('[data-action="world-map-march"][data-march-purpose="4"]').click();
    assert.equal(await field("to-x").inputValue(), String(x + 1));
    assert.equal(await field("to-y").inputValue(), String(y));
    await field("march-hero").selectOption(hero);
    await field("march-unit").selectOption("1");
    await field("march-count").fill(String(troopCount));
    await action("march").click();
    const march = await until("the submitted march", () => sql(`
      SELECT m.march_id FROM march_order m JOIN field_army a USING(server_id,army_id)
      WHERE m.server_id=1 AND a.owner_player_id=:'player' AND :'hero'=ANY(a.hero_ids)
        AND m.to_x=:'tx' AND m.to_y=:'ty' AND m.status=1;`, { player, hero, tx:x + 1, ty:y }));
    step("dispatched from selected tile", { march, hero, target: [x + 1, y] });
    const [departure, arrival] = sql(`SELECT floor(extract(epoch FROM depart_at)*1000)::bigint,
      floor(extract(epoch FROM arrive_at)*1000)::bigint FROM march_order WHERE server_id=1 AND march_id=:'march'`,
      { march }).split("|").map(Number);
    await openMap();
    assert.match(await role("world-map-status").innerText(), /行军\s*1\s*条/);
    await verifyMovement(1, departure, arrival);
    const report = await until("the settled battle report", () => sql(`
      SELECT b.report_id FROM battle_report b JOIN march_order m ON m.server_id=b.server_id
      WHERE m.server_id=1 AND m.march_id=:'march' AND b.attacker_player_id=:'player'
        AND b.location_x=m.to_x AND b.location_y=m.to_y AND b.created_at>=m.depart_at;`, { march, player }),
      arrival - Date.now() + 20000);
    const returnEnd = Number(sql(`SELECT floor(extract(epoch FROM return_finish_at)*1000)::bigint
      FROM march_order WHERE server_id=1 AND march_id=:'march' AND status=3`, { march }));
    assert(returnEnd > arrival, "survivors must be returning");
    await verifyMovement(-1, arrival, returnEnd);
    const survivors = Number(sql(`SELECT t.count FROM army_troop t JOIN march_order m USING(server_id,army_id)
      WHERE m.server_id=1 AND m.march_id=:'march' AND t.unit_cfg_id=1`, { march }));
    assert(survivors > 0);
    await until("survivors credited to the originating city", () => sql(`SELECT m.march_id FROM march_order m
      JOIN city_troop t ON (t.server_id,t.city_id)=(m.server_id,m.origin_city_id)
      WHERE m.server_id=1 AND m.march_id=:'march' AND m.status=4 AND t.unit_cfg_id=1 AND t.count=:'survivors'`,
      { march, survivors }), returnEnd - Date.now() + 20000);
    await until("the completed route to leave the stationary world map",
      async () => /行军\s*0\s*条/.test(await role("world-map-status").innerText()));
    step("survivors returned and route cleared", { march, survivors });
    await action("world-map-close").click();
    const rounds = JSON.parse(sql(`SELECT detail->'Rounds' FROM battle_report WHERE server_id=1
      AND report_id=:'report' AND attacker_player_id=:'player'`, { report, player }));
    assert(rounds.length >= 2, "settlement must contain multiple real rounds");
    const firstRound = await openReport(report);
    assert(firstRound.includes("第 " + rounds[0].Round + " 回合"));
    assert.equal(await role("lane-ruler").innerText(), "距离 " + rounds[0].Distance);
    await action("replay-next").click();
    assert((await role("replay-caption").innerText()).includes("第 " + rounds[1].Round + " 回合"));
    await action("replay-prev").click();
    assert.equal(await role("replay-caption").innerText(), firstRound);
    await page.locator('[data-replay-speed="4"]').click();
    assert(await page.locator('[data-replay-speed="4"].active').isVisible());
    await action("replay-toggle").click();
    assert.equal(await action("replay-toggle").innerText(), "暂停");
    await action("replay-toggle").click();
    assert.equal(await action("replay-toggle").innerText(), "播放");
    await action("replay-toggle").click();
    await until("visible replay progression", async () => (await role("replay-caption").innerText()) !== firstRound);
    await action("replay-settlement").click();
    assert.equal(await role("replay-caption").innerText(), "战斗已结束");
    await action("replay-prev").click();
    assert.match(await role("replay-caption").innerText(), /第\s*\d+\s*回合/);
    step("played persisted battle report", { report, rounds: rounds.length, firstRound });
    await shot("replay");
    await chooseServer();
    await action("login-existing").click();
    await page.locator(".main-city-toolbar").waitFor();
    assert.equal(await openReport(report), firstRound);
    step("same report reopened after reload and login", { report });
  }
  assert.deepEqual(errors, []);
  evidence.passed = true;
} catch (error) {
  evidence.error = String(error.stack ?? error);
  evidence.status = (await page.locator("body").innerText().catch(() => "")).slice(-4500);
  await shot("failure").catch(() => {});
  throw error;
} finally {
  await writeFile(path.join(out, "result.json"), JSON.stringify(evidence, null, 2));
  await browser.close();
}
