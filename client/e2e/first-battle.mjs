/** Run against the built client and its disposable PostgreSQL 17 game database.
 * APP_URL, DATABASE_URL, and optional PSQL_PATH, CHROMIUM_PATH, SCREENSHOT_DIR.
 * Set RECRUIT_ONLY=1 to finish after the verified barracks flow.
 * Set FORMATION_TEST=1 to compare two commanders and dispatch a mixed army.
 * Set MAP_INTEL_TEST=1 to exercise live scouting, recall and map tracking.
 * Set FIELD_GATHER_TEST=1 to exercise gathering on the captured field.
 * Set CIVIC_ONLY=1 to verify the hall's civic controls after founding a city.
 * Set OUTER_ONLY=1 to verify field production and construction after founding a city.
 * Set ACADEMY_ONLY=1 to build an academy, inspect its catalog, and start a real research job.
 * ACADEMY_RESTART_PATH is an optional executable that restarts the same disposable server after advancing one research job.
 * Set MARKET_ONLY=1 to verify merchant quotes, player listings, delivery and warehouse protection.
 * Set WALL_ONLY=1 to verify wall construction and wounded recovery with a seeded casualty fixture.
 * The hall completes through a normal speedup. SQL advances the recruit and optional gather clocks.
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
const recruitOnly = process.env.RECRUIT_ONLY === "1";
const formationTest = !recruitOnly && process.env.FORMATION_TEST === "1";
const mapIntelTest = !recruitOnly && process.env.MAP_INTEL_TEST === "1";
const fieldGatherTest = !recruitOnly && process.env.FIELD_GATHER_TEST === "1";
const civicOnly = process.env.CIVIC_ONLY === "1";
const outerOnly = process.env.OUTER_ONLY === "1";
const academyOnly = process.env.ACADEMY_ONLY === "1";
const marketOnly = process.env.MARKET_ONLY === "1";
const wallOnly = process.env.WALL_ONLY === "1";
const troopCount = fieldGatherTest || (formationTest && mapIntelTest) ? 110 : formationTest || mapIntelTest ? 120 : 140;
const extraTroopCount = formationTest ? 4 : 0;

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

async function verifyCityCivic(player) {
  const hall = action("open-courtyard-hall");
  const panel = page.locator(".building-panel");
  const tab = name => panel.locator('[data-hall-view="' + name + '"]');
  const stat = name => panel.locator('[data-civic-value="' + name + '"]');
  const meter = name => panel.locator('[data-civic-meter="' + name + '"]');
  const feedback = message => role("civic-feedback").filter({ hasText: message }).waitFor();
  const cityCivic = () => sql(`SELECT c.tax_rate,c.work_rate FROM city_civic c JOIN player_city p USING(server_id,city_id)
    WHERE p.server_id=1 AND p.player_id=:'player'`, { player });
  const wallet = () => sql("SELECT food,wood FROM player_wallet WHERE server_id=1 AND player_id=:'player'", { player }).split("|").map(Number);
  await hall.click();
  assert.equal(await tab("upgrade").getAttribute("aria-pressed"), "true");
  await role("build-level").waitFor();
  await tab("civic").click();
  await role("civic-snapshot").waitFor();
  assert.equal(await role("civic-city-name").innerText(), "首战城");
  assert(await role("build-level").isHidden());
  assert(await role("rank").isHidden());
  const [population, cap] = await meter("population").evaluate(el => [el.value, el.max]);
  assert(population > 0 && cap >= population);
  assert.match(await stat("pacify").innerText(), /消耗 100 金/);
  assert.match(await stat("levy").innerText(), /粮食、木材各 \+[0-9,]+/);
  const [oldTax] = cityCivic().split("|").map(Number);
  const oldTaxIncome = Number((await stat("tax-income").innerText()).match(/\d+/)?.[0]);
  const oldMoraleTarget = Number((await stat("target-morale").innerText()).match(/\d+/)?.[0]);
  await page.screenshot({ path: path.join(out, "civic-desktop.png"), animations: "disabled" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
  const bounds = await panel.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 390, JSON.stringify(bounds));
  await page.screenshot({ path: path.join(out, "civic-mobile.png"), animations: "disabled" });
  await field("civic-tax").fill("31");
  assert(await action("decree-tax").isDisabled());
  await field("civic-tax").fill("28");
  assert.equal(await panel.locator('[data-civic-slider="tax"]').inputValue(), "28");
  assert.equal(await stat("current-tax").innerText(), `已生效 ${oldTax}%`);
  await action("decree-tax").click();
  await feedback("税率已调整为 28%");
  assert(Number((await stat("tax-income").innerText()).match(/\d+/)?.[0]) > oldTaxIncome);
  assert(Number((await stat("target-morale").innerText()).match(/\d+/)?.[0]) < oldMoraleTarget);
  const workSlider = panel.locator('[data-civic-slider="work"]');
  await workSlider.press("Home");
  assert.equal(await field("civic-work").inputValue(), "20");
  await action("decree-work").click();
  await feedback("开工率已调整为 20%");
  assert.equal(await meter("work").evaluate(el => el.value), 20);
  assert.equal(cityCivic(), "28|20");
  await page.screenshot({ path: path.join(out, "civic-policy-mobile.png"), animations: "disabled" });

  const before = wallet();
  const levyGain = Number((await stat("levy").innerText()).match(/\+([0-9,]+)/)?.[1]?.replaceAll(",", ""));
  assert(levyGain > 0);
  await action("decree-levy").click();
  await feedback("粮食和木材已入库");
  assert(wallet().every((amount, i) => amount >= before[i] + levyGain));
  await field("civic-name").fill("临水城");
  await action("decree-rename").click();
  await feedback("城池已更名为临水城");
  assert.equal(await role("civic-city-name").innerText(), "临水城");
  await tab("chief").click();
  await role("city-chief-current").waitFor();
  assert(await role("civic-snapshot").isHidden());
  await tab("realm").click();
  await role("rank").waitFor();
  await tab("upgrade").click();
  await role("build-level").waitFor();
  await chooseServer();
  await action("login-existing").click();
  await hall.click();
  await tab("civic").click();
  await role("civic-city-name").filter({ hasText: "临水城" }).waitFor();
  assert.equal(await field("civic-tax").inputValue(), "28");
  assert.equal(await field("civic-work").inputValue(), "20");
  step("civic meters and decrees update immediately and survive login", { population, cap, tax: 28, work: 20, levyGain });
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
  await building.locator('[data-hall-view="civic"]').click();
  await role("civic-snapshot").waitFor();
  await field("civic-work").fill("20");
  await action("decree-work").click();
  await role("civic-feedback").filter({ hasText: "开工率已调整为 20%" }).waitFor();
  await building.locator(".product-panel-close").click();
  await until("updated farm production", async () => (await readRate("farm")) === Math.floor(initialFoodRate * 0.2));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
  for (const tile of await directory.locator("button").all()) {
    const bounds = await tile.boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 390, JSON.stringify(bounds));
  }
  giveBuildSpeedups(player, 1);
  await plot("lumber").click();
  await role("build-title").filter({ hasText: "伐木场" }).waitFor();
  await page.keyboard.press("Escape");
  assert(await plot("lumber").evaluate(el => el === document.activeElement));
  await plot("lumber").click();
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
  await queue.locator(".product-panel-close").click();
  await until("built lumber plot and its real production", async () => await plot("lumber").getAttribute("data-status") === "built" && await readRate("lumber") > 0);
  assert.deepEqual(await capacity(), [2, 4]);
  assert(await progress.isHidden());
  await shot("outer-complete-mobile");
  step("outer city production follows work policy and construction survives login", {
    initialFoodRate, adjustedFoodRate: await readRate("farm"), woodRate: await readRate("lumber"),
    progress: reloadedProgress, plots: await capacity(),
  });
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

  const cityDirectory = action("toggle-city-directory");
  if (await cityDirectory.isVisible()) await cityDirectory.click();
  await page.getByRole("navigation", { name: "内城建筑" }).locator('[data-slot-key="academy"]').click();
  await page.locator('[data-academy-tab="research"]').click();
  const technics = role("technic-list");
  await until("the academy catalog", async () => (await technics.locator("button").count()) === 28);
  assert.equal(await technics.locator("button:disabled").count(), 0);
  const first = await role("technic-detail").innerText();
  await technics.locator("button").nth(1).click();
  assert.notEqual(await role("technic-detail").innerText(), first);
  assert(await action("research-technic").isDisabled());
  await shot("academy");
  await page.locator(".building-panel:visible .product-panel-close").click();
  if (await cityDirectory.getAttribute("aria-expanded") === "true") await cityDirectory.click();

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

async function verifyCourtyardUpgrade(player) {
  const hall = action("open-courtyard-hall");
  const level = role("courtyard-hall-level");
  const detail = role("courtyard-hall-detail");
  const progress = role("courtyard-hall-progress");
  const directory = page.getByRole("navigation", { name: "内城建筑" });
  const panel = page.locator(".building-panel");
  const wood = page.locator('[data-resource="wood"] .hud-resource-amount');
  const readWood = async () => Number((await wood.innerText()).replaceAll(",", ""));
  await hall.waitFor();
  await hall.locator("img").evaluate(image => image.decode());
  assert.equal(await level.innerText(), "1 级");
  assert(!(await directory.isVisible()));
  await shot("courtyard-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
  await hall.waitFor();
  await shot("courtyard-portrait");
  const woodBefore = await readWood();
  await hall.click();
  await role("build-unlock").filter({ hasText: "完工后可建军营、客栈" }).waitFor();
  await page.keyboard.press("Escape");
  assert(await hall.evaluate(el => el === document.activeElement), "closing the panel must return keyboard focus to the hall");
  await hall.click();
  await shot("courtyard-upgrade");
  await action("confirm-upgrade").click();
  await role("build-preview").filter({ hasText: "升级进行中" }).waitFor();
  await panel.locator(".product-panel-close").click();

  const readProgress = () => progress.evaluate(el => el.value);
  const [start, finish] = sql(`
    SELECT floor(extract(epoch FROM start_at)*1000)::bigint, floor(extract(epoch FROM finish_at)*1000)::bigint
    FROM work_queue WHERE server_id=1 AND player_id=:'player' AND queue_type=1 AND status=1 AND payload->>'slot'='hall'
  `, { player }).split("|").map(Number);
  assert(start > 0 && finish > start);
  await progress.waitFor();
  assert((await readProgress()) < 0.25, "a newly started upgrade must not appear half finished");
  assert(await readWood() < woodBefore, "wood debit must be visible");
  await shot("courtyard-building-portrait");
  await page.setViewportSize({ width: 1600, height: 900 });
  await shot("courtyard-building-desktop");

  giveBuildSpeedups(player, 1);
  await chooseServer();
  await action("login-existing").click();
  await progress.waitFor();
  const progressAfterLogin = await readProgress();
  assert(Math.abs(progressAfterLogin - (Date.now() - start) / (finish - start)) < 0.05,
    "the reloaded progress must agree with the persisted queue interval");
  await openSpeedupBag();
  await speedUpCourtyardBuild("hall");
  await level.filter({ hasText: "2 级" }).waitFor();
  await detail.filter({ hasText: "可建军营、客栈" }).waitFor();
  assert(!(await progress.isVisible()));
  await shot("courtyard-complete-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("courtyard-complete-portrait");
  await action("toggle-city-directory").click();
  await directory.locator('[data-slot-key="barracks"]').click();
  assert(await action("confirm-upgrade").isEnabled(), "barracks must be available at hall level 2");
  await panel.locator(".product-panel-close").click();
  await action("toggle-city-directory").click();
  await page.setViewportSize({ width: 1600, height: 900 });
  step("government hall upgrade", { beforeLevel: 1, afterLevel: 2, progressAfterLogin });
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

async function speedUpCourtyardBuild(slot) {
  await action(`open-courtyard-${slot}`).click();
  const queue = page.locator('[data-center-panel="queue"]:visible');
  await queue.locator(`#queue-build-row-${slot} [data-action="speedup-build"]:enabled`).click();
  await queue.locator(".product-panel-close").click();
}

async function verifyCourtyardGrowth(player) {
  const stage = page.locator("#layout-frame.city-courtyard");
  await page.waitForFunction(() => {
    const box = document.querySelector("#city-stage").getBoundingClientRect();
    return Math.abs(box.width - 1600) < 2 && Math.abs(box.height - 900) < 2;
  });
  const hall = action("open-courtyard-hall");
  const hallArt = hall.locator("img");
  const bounds = await hallArt.boundingBox();
  const barracks = action("open-courtyard-barracks");
  const inn = action("open-courtyard-inn");
  const academy = action("open-courtyard-academy");
  const wall = action("open-courtyard-wall");
  const panel = page.locator(".building-panel");
  const closeBuilding = () => panel.locator(".product-panel-close").click();

  await barracks.waitFor();
  await inn.waitFor();
  assert(!(await academy.isVisible()) && !(await wall.isVisible()));
  assert.equal(await role("courtyard-barracks-level").innerText(), "可建造");

  giveBuildSpeedups(player, 5);
  await openSpeedupBag();
  await barracks.click();
  assert(!(await action("open-barracks-recruit").isVisible()));
  await action("confirm-upgrade").click();
  await role("build-preview").filter({ hasText: "升级进行中" }).waitFor();
  await closeBuilding();
  const barracksProgress = role("courtyard-barracks-progress");
  await barracksProgress.waitFor();
  assert.match(await role("courtyard-barracks-detail").innerText(), /建造中/);
  assert(!(await barracks.locator("img").isVisible()), "queued work must not appear built");
  await shot("courtyard-barracks-construction");
  await speedUpCourtyardBuild("barracks");
  await role("courtyard-barracks-level").filter({ hasText: /^1 级$/ }).waitFor();
  await barracks.locator("img").evaluate(img => img.decode());
  assert(!(await barracksProgress.isVisible()));
  await barracks.click();
  await action("open-barracks-recruit").click();
  const military = page.locator('[data-center-panel="military"]:visible');
  await military.locator('[data-field="recruit-count"]').waitFor();
  await military.locator(".product-panel-close").click();

  await hall.click();
  await action("confirm-upgrade").click();
  await role("build-preview").filter({ hasText: "升级进行中" }).waitFor();
  await closeBuilding();
  await speedUpCourtyardBuild("hall");
  await role("courtyard-hall-level").filter({ hasText: /^3 级$/ }).waitFor();
  await stage.waitFor();
  const grownBounds = await hallArt.boundingBox();
  assert(bounds && grownBounds && Math.abs(bounds.x - grownBounds.x) < 3 &&
    Math.abs(bounds.y - grownBounds.y) < 3,
  `hall upgrade should keep the same view: ${JSON.stringify({ bounds, grownBounds })}`);
  await academy.waitFor();
  await wall.waitFor();
  for (const [key, entry] of [["inn", inn], ["academy", academy], ["wall", wall]]) {
    await entry.click();
    assert(await action("confirm-upgrade").isEnabled(), `${key} must become buildable at hall level 3`);
    await action("confirm-upgrade").click();
    await role("build-preview").filter({ hasText: "升级进行中" }).waitFor();
    await closeBuilding();
    await speedUpCourtyardBuild(key);
    await role(`courtyard-${key}-level`).filter({ hasText: /^1 级$/ }).waitFor();
    await entry.locator("img").evaluate(img => img.decode());
    await entry.click();
    await panel.waitFor({ state: "visible" });
    if (key === "academy") await role("technic-list").locator("button").first().waitFor();
    if (key === "wall") await role("wall-defenses").waitFor();
    await closeBuilding();
  }
  assert.equal(await role("courtyard-hall-detail").innerText(), "可建招贤馆");
  await shot("courtyard-growth-desktop");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
  for (const entry of [barracks, inn, academy, wall]) {
    const box = await entry.boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= 390 &&
      box.y >= 56 && box.y + box.height < 790, "portrait building entry must fit above the navigation");
  }
  await shot("courtyard-growth-portrait");
  await page.setViewportSize({ width: 1600, height: 900 });
  step("courtyard buildings grow in the same scene", { hall: 3, completed: ["barracks", "inn", "academy", "wall"], portrait: true });
}

async function verifyAcademy(player) {
  const academy = action("open-courtyard-academy");
  const panel = page.locator('.building-panel:visible');
  const entries = role("technic-list").locator("button");
  const food = () => Number(sql("SELECT food FROM player_wallet WHERE server_id=1 AND player_id=:'player'", { player }));
  giveBuildSpeedups(player, 2);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openSpeedupBag();
  for (const level of [2, 3]) {
    await academy.click();
    await panel.locator('[data-academy-tab="expand"]').click();
    await action("confirm-upgrade").click();
    await role("build-preview").filter({ hasText: "升级进行中" }).waitFor();
    await panel.locator(".product-panel-close").click();
    await speedUpCourtyardBuild("academy");
    await role("courtyard-academy-level").filter({ hasText: new RegExp("^" + level + " 级$") }).waitFor();
  }
  await academy.click();
  await until("all available and locked technics", async () => (await entries.count()) === 28);
  await page.screenshot({ path: path.join(out, "academy-desktop.png"), animations: "disabled" });
  await field("technic-category").selectOption("military");
  assert(await entries.count() < 28);
  await field("technic-search").fill("医");
  await until("searched military tech", async () => (await entries.count()) === 1);
  assert.equal(await role("technic-name").innerText(), "医术");
  assert.match(await role("technic-requirements").innerText(), /农术 5 级/);
  assert(await action("research-technic").isDisabled());
  await page.screenshot({ path: path.join(out, "academy-locked.png"), animations: "disabled" });
  await field("technic-category").selectOption("");
  await field("technic-search").fill("农术");
  const chosen = role("technic-list").getByRole("button", { name: /农术/ });
  assert(await chosen.isVisible());
  assert.match(await role("technic-effects").innerText(), /粮食产量\s*\+0% → \+2%/);
  const cost = Number((await role("technic-cost").locator("div").filter({ hasText: "粮食" }).locator("dd").innerText()).replaceAll(",", ""));
  const before = food();
  await action("research-technic").click();
  await role("research-progress").waitFor();
  assert(await action("research-technic").isDisabled());
  assert(Math.abs(food() - (before - cost)) <= 2);
  const [start, finish] = sql(`SELECT floor(extract(epoch FROM start_at)*1000)::bigint,
    floor(extract(epoch FROM finish_at)*1000)::bigint FROM work_queue
    WHERE server_id=1 AND player_id=:'player' AND queue_type=2 AND status=1`, { player }).split("|").map(Number);
  assert(start > 0 && finish > start);
  await page.clock.setFixedTime(start + Math.floor((finish - start) / 2));
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseServer();
  await action("login-existing").click();
  await academy.click();
  await role("research-progress").waitFor();
  const halfway = await role("research-progress").evaluate(el => el.value);
  assert(Math.abs(halfway - 50) <= 1);
  assert.equal(await role("technic-progress").evaluate(el => el.value), 0);
  const bounds = await panel.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await shot("academy-researching-mobile");
  step("research catalog, prerequisites, real cost and resumed timer verified", { halfway, cost });

  if (process.env.ACADEMY_RESTART_PATH) {
    assert(sql(`UPDATE work_queue SET start_at=start_at-interval '10 minutes', finish_at=finish_at-interval '10 minutes'
      WHERE server_id=1 AND player_id=:'player' AND queue_type=2 AND status=1 RETURNING queue_id`, { player }));
    const restarted = spawnSync(process.env.ACADEMY_RESTART_PATH, [], { encoding: "utf8", timeout: 20000 });
    assert(restarted.status === 0, restarted.error?.message ?? restarted.stderr);
    await page.clock.setFixedTime(Date.now());
    await chooseServer();
    await action("login-existing").click();
    await academy.click();
    await until("settled research after server restart", () => sql(`SELECT level FROM player_research
      WHERE server_id=1 AND player_id=:'player' AND tech_cfg_id=1`, { player }) === "1");
    await action("refresh-technics").click();
    await role("technic-level-range").filter({ hasText: "1 / 10 级" }).waitFor();
    assert.match(await role("technic-effects").innerText(), /粮食产量\s*\+2% → \+4%/);
    assert(await role("research-progress").isHidden());
    await shot("academy-completed-mobile");
    step("server restart settled the existing job and displayed next-level effect", { technic: "农术", level: 1 });
  }
}

async function verifyMarket(player, x, y) {
  const directory = page.getByRole("navigation", { name: "内城建筑" });
  const panel = page.locator(".building-panel:visible");
  const queue = page.locator('[data-center-panel="queue"]:visible');
  const tab = name => panel.locator('[data-market-tab="' + name + '"]');
  const wallet = () => sql("SELECT food,wood,stone,gold FROM player_wallet WHERE server_id=1 AND player_id=:'player'", { player }).split("|").map(Number);
  const refreshNotice = text => role("market-feedback").filter({ hasText: text }).waitFor();
  const openSlot = async slot => {
    if (!await directory.isVisible()) await action("toggle-city-directory").click();
    await directory.locator('[data-slot-key="' + slot + '"]').click();
  };
  const finishBuild = async slot => {
    await action("confirm-upgrade").click();
    await role("build-preview").filter({ hasText: "升级进行中" }).waitFor();
    await panel.locator(".product-panel-close").click();
    await openSlot(slot);
    await queue.locator(`#queue-build-row-${slot} [data-action="speedup-build"]:enabled`).click();
    await queue.locator(".product-panel-close").click();
    await until("completed building " + slot, () => sql(`SELECT b.level FROM city_building b JOIN player_city c USING(server_id,city_id)
      WHERE b.server_id=1 AND c.player_id=:'player' AND b.slot_key=:'slot'`, { player, slot }) === (slot === "hall" ? "4" : "1"));
  };
  giveBuildSpeedups(player, 3);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openSpeedupBag();
  await openSlot("hall");
  await finishBuild("hall");
  for (const slot of ["market", "warehouse"]) {
    await openSlot(slot);
    await finishBuild(slot);
  }
  await openSlot("market");
  await role("market-listing-count").filter({ hasText: "挂单 0 / 1" }).waitFor();
  await role("merchant-unit-price").filter({ hasText: "0.1 金" }).waitFor();
  const bounds = await panel.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 1600);
  assert.equal(await role("merchant-total").evaluate(el => getComputedStyle(el.parentElement).gridColumn), "1 / -1");
  await field("market-amount").fill("11");
  assert.equal(await role("merchant-total").innerText(), "2 金");
  assert(await action("buy-merchant").isDisabled());
  assert.match(await role("merchant-problem").innerText(), /还差 2 金/);
  await page.screenshot({ path: path.join(out, "market-desktop.png"), animations: "disabled" });

  await page.setViewportSize({ width: 390, height: 844 });
  await panel.locator('[data-merchant-mode="sell"]').click();
  assert.equal(await role("merchant-total").innerText(), "1 金");
  await field("market-resource").selectOption("1");
  await field("market-amount").fill("1000");
  const [, woodBefore] = wallet();
  await action("sell-merchant").click();
  await refreshNotice("获得 100 金");
  assert.equal(await role("market-status").innerText(), "黄金 100");
  assert(wallet()[1] <= woodBefore - 998);
  await panel.locator('[data-merchant-mode="buy"]').click();
  await field("market-resource").selectOption("0");
  await field("market-amount").fill("11");
  const before = wallet();
  await action("buy-merchant").click();
  await refreshNotice("支付 2 金");
  assert.equal(wallet()[3], before[3] - 2);
  assert(wallet()[0] >= before[0] + 11);
  await page.screenshot({ path: path.join(out, "market-receipt-mobile.png"), animations: "disabled" });

  await tab("own").click();
  await field("offer-resource").selectOption("2");
  await field("offer-amount").fill("51");
  await field("offer-price").fill("0.4");
  assert(await action("create-offer").isDisabled());
  await field("offer-price").fill("0.2");
  assert.equal(await role("offer-proceeds").innerText(), "11 金");
  const stoneBefore = wallet()[2];
  await action("create-offer").click();
  await refreshNotice("已发布 51 石料挂单");
  assert.equal(wallet()[2], stoneBefore - 51);
  assert.equal(await role("market-listing-capacity").evaluate(el => el.value), 1);
  await action("cancel-offer").click();
  await refreshNotice("资源已返还");
  assert.equal(wallet()[2], stoneBefore);
  assert.equal(await role("market-listing-capacity").evaluate(el => el.value), 0);

  const peer = Number(player) + 1000000;
  const peerCity = Number(player) + 2000000;
  const peerOffer = sql(`WITH a AS (
       INSERT INTO account(login_name,password_hash) VALUES (:'peerLogin','fixture') RETURNING account_id)
       INSERT INTO player(server_id,player_id,account_id,display_name) SELECT 1,:'peer',account_id,'邻城行商' FROM a;
       INSERT INTO player_city(server_id,city_id,player_id,name,x,y) VALUES (1,:'peerCity',:'peer','邻城行商',:'x',:'y');
       INSERT INTO player_wallet(server_id,player_id,food,wood,stone,iron,gold) VALUES (1,:'peer',0,0,0,0,0);
       INSERT INTO market_offer(server_id,seller_player_id,seller_city_id,resource_type,amount,price_milli,gold_total,range_hours)
         VALUES (1,:'peer',:'peerCity',0,200,100,20,1) RETURNING offer_id;`, { peer, peerCity, peerLogin: "market_peer_" + player, x: x + 8, y });
  await tab("offers").click();
  await action("refresh-market").click();
  await role("market-offers").getByText(/邻城行商/).waitFor();
  await role("market-offers").locator(`[data-action="buy-offer"][data-offer-id="${peerOffer}"]`).click();
  await refreshNotice("商队已出发");
  const [id, start, finish] = sql(`SELECT offer_id, floor(extract(epoch FROM delivery_started_at)*1000)::bigint,
    floor(extract(epoch FROM deliver_at)*1000)::bigint FROM market_offer
    WHERE server_id=1 AND buyer_player_id=:'player' AND seller_player_id=:'peer' AND status=1`, { player, peer }).split("|").map(Number);
  assert(String(id) === peerOffer && finish > start);
  await page.clock.setFixedTime(start + Math.floor((finish - start) / 2));
  await chooseServer();
  await action("login-existing").click();
  await openSlot("market");
  await tab("deliveries").click();
  const delivery = role("market-deliveries").locator("[data-delivery-id]");
  await delivery.waitFor();
  assert.equal(await delivery.locator("progress").evaluate(el => el.value), 50);
  await page.screenshot({ path: path.join(out, "market-delivery-mobile.png"), animations: "disabled" });

  const foodBefore = wallet()[0];
  assert.equal(sql(`UPDATE market_offer SET deliver_at=now()-interval '1 second'
    WHERE server_id=1 AND offer_id=:'id' AND buyer_player_id=:'player' AND status=1 RETURNING offer_id`, { id, player }), String(id));
  await page.clock.setFixedTime(finish + 1000);
  await refreshNotice("商队货物已入库");
  assert(await delivery.isHidden());
  assert(wallet()[0] >= foodBefore + 200);
  assert.equal(sql("SELECT gold FROM player_wallet WHERE server_id=1 AND player_id=:'peer'", { peer }), "20");
  await panel.locator(".product-panel-close").click();
  await openSlot("warehouse");
  const warehouseTabs = role("warehouse-view-switch");
  const warehouseStockTab = warehouseTabs.locator('[data-warehouse-tab="stock"]');
  assert.equal(await warehouseStockTab.getAttribute("aria-pressed"), "true");
  const stockTabBounds = await warehouseStockTab.boundingBox();
  assert(stockTabBounds.width > (await warehouseTabs.boundingBox()).width * 0.45);
  assert(await role("build-level").isHidden());
  await role("storehouse-status").filter({ hasText: "仓库 1 级" }).waitFor();
  const foodCard = role("storehouse-resources").locator('[data-stock-resource="food"]');
  await foodCard.waitFor();
  const [protectedFood, stock] = await foodCard.locator("progress").evaluate(el => [el.value, el.max]);
  assert.equal(protectedFood, Math.floor(stock * 0.04));
  assert.match(await role("storehouse-capacity").innerText(), /160,000/);
  await page.screenshot({ path: path.join(out, "warehouse-mobile.png"), animations: "disabled" });
  step("market quotes, withdrawals, delivered trade and protected inventory verified", { paid: 2, received: 200, deliveryProgress: 50, protectedFood });
}

async function verifyWall(player) {
  const panel = page.locator(".building-panel:visible");
  const close = () => panel.locator(".product-panel-close").click();
  const wall = action("open-courtyard-wall");
  const tab = name => panel.locator(`[data-wall-tab="${name}"]`);
  const receipt = message => role("wall-feedback").filter({ hasText: message }).waitFor();
  const city = sql("SELECT city_id FROM player_city WHERE server_id=1 AND player_id=:'player'", { player });
  await wall.click();
  await role("wall-status").filter({ hasText: "占用 0 / 20" }).waitFor();
  assert.equal(await tab("defenses").getAttribute("aria-pressed"), "true");
  assert(await role("build-level").isHidden());
  assert.equal(await role("wall-build-options").locator("button").count(), 5);
  await role("wall-build-options").getByRole("button", { name: /箭塔/ }).click();
  await field("wall-build-count").fill("5");
  assert(await action("build-defense").isDisabled());
  assert.match(await role("wall-build-problem").innerText(), /最多还可容纳 4 座/);
  await field("wall-build-count").fill("2");
  assert.equal(await role("wall-build-space").innerText(), "占用 10 · 建成后剩余 10");
  assert.equal(await panel.locator('[data-wall-cost="iron"] dd').innerText(), "100");
  assert.equal(await action("build-defense").innerText(), "建造 2 座箭塔");
  await shot("wall-desktop");
  const iron = () => Number(sql("SELECT iron FROM player_wallet WHERE server_id=1 AND player_id=:'player'", { player }));
  const ironBefore = iron();
  await action("build-defense").click();
  await receipt("已建造 2 座箭塔");
  const [used, capacity] = await role("wall-capacity").evaluate(el => [el.value, el.max]);
  assert.deepEqual([used, capacity], [10, 20]);
  assert.equal(sql("SELECT wall_tower FROM city_civic WHERE server_id=1 AND city_id=:'city'", { city }), "2");
  const ironSpent = ironBefore - iron();
  assert(ironSpent >= 99 && ironSpent <= 100);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().width <= 390);
  const optionBounds = await role("wall-build-options").locator("button").evaluateAll(buttons => buttons.map(button => {
    const { y, right } = button.getBoundingClientRect();
    return { y, right };
  }));
  assert(optionBounds.every(option => option.y === optionBounds[0].y && option.right <= 390));
  await shot("wall-mobile");
  await tab("expand").click();
  await action("confirm-upgrade").waitFor();
  await tab("recovery").click();
  await role("wounded-status").filter({ hasText: "当前没有伤兵" }).waitFor();
  assert(await action("heal-wounded").isHidden());
  await close();

  sql(`UPDATE city_troop SET count=20,wounded=8 WHERE server_id=1 AND city_id=:'city' AND unit_cfg_id=1;
       UPDATE city_troop SET count=5,wounded=2 WHERE server_id=1 AND city_id=:'city' AND unit_cfg_id=3;
       UPDATE player_wallet SET gold=12 WHERE server_id=1 AND player_id=:'player';`, { city, player });
  const directory = page.getByRole("navigation", { name: "内城建筑" });
  if (!await directory.isVisible()) await action("toggle-city-directory").click();
  await directory.locator('[data-slot-key="drill_ground"]').click();
  await action("open-wounded").click();
  await role("wounded-status").filter({ hasText: "伤兵 10 人" }).waitFor();
  assert.equal(await tab("recovery").getAttribute("aria-pressed"), "true");
  await role("wounded-options").getByRole("button", { name: /步兵/ }).click();
  await field("wall-heal-count").fill("5");
  assert.equal(await role("wall-heal-quote").innerText(), "3 金 / 人 · 应付 15 金");
  assert.match(await role("wall-heal-problem").innerText(), /还差 3 金/);
  assert(await action("heal-wounded").isDisabled());
  await panel.locator('[data-wall-max="recovery"]').click();
  assert.equal(await field("wall-heal-count").inputValue(), "4");
  assert.equal(await action("heal-wounded").innerText(), "治疗 4 人");
  await shot("wall-recovery-mobile");
  await action("heal-wounded").click();
  await receipt("已治疗步兵 4 人，支付 12 金");
  assert.equal(await role("wall-heal-ready").innerText(), "可出战 24 人 · 伤兵 4 人");
  assert.deepEqual(await role("wall-heal-meter").evaluate(el => [el.value, el.max]), [4, 28]);
  assert.equal(await role("wounded-gold").innerText(), "黄金 0");
  assert.equal(sql("SELECT count,wounded FROM city_troop WHERE server_id=1 AND city_id=:'city' AND unit_cfg_id=1", { city }), "24|4");
  assert.equal(sql("SELECT gold FROM player_wallet WHERE server_id=1 AND player_id=:'player'", { player }), "0");
  await shot("wall-healed-mobile");
  await chooseServer();
  await action("login-existing").click();
  await wall.click();
  await role("wall-status").filter({ hasText: "占用 10 / 20" }).waitFor();
  await tab("recovery").click();
  await role("wounded-status").filter({ hasText: "伤兵 6 人" }).waitFor();
  assert.equal(await role("wall-heal-ready").innerText(), "可出战 24 人 · 伤兵 4 人");
  step("wall batch, exact healing quote, ready troops and restored city state verified", { used, capacity, towers: 2, healed: 4, goldSpent: 12 });
}

async function openBarracksRecruit() {
  await action("open-courtyard-barracks").click();
  await action("open-barracks-recruit").click();
  await action("recruit-max").waitFor({ state: "visible" });
}

async function recruitReceipt(player, unit, count) {
  return until("the real recruit receipt", () => sql(`
    SELECT r.queue_id FROM mil_recruit_receipt r JOIN mil_recruit_origin o USING(server_id,queue_id)
    WHERE r.server_id=1 AND o.player_id=:'player' AND r.unit_cfg_id=:'unit' AND r.count=:'count'`,
    { player, unit, count }));
}

function shiftActiveRecruit(player, queue, seconds) {
  // Move the receipt and queue together in the disposable database.
  const shifted = sql(`
    WITH shifted AS (
      UPDATE mil_recruit_receipt r SET accepted_at=accepted_at-make_interval(secs=>:'seconds'),
        initial_start_at=initial_start_at-make_interval(secs=>:'seconds'),
        initial_finish_at=initial_finish_at-make_interval(secs=>:'seconds')
      FROM mil_recruit_origin o WHERE (r.server_id,r.queue_id)=(o.server_id,o.queue_id)
        AND r.server_id=1 AND o.player_id=:'player' AND r.queue_id=:'queue'
      RETURNING r.initial_start_at, r.initial_finish_at
    )
    UPDATE work_queue SET start_at=shifted.initial_start_at, finish_at=shifted.initial_finish_at
      FROM shifted WHERE server_id=1 AND player_id=:'player' AND queue_id=:'queue' AND status=1
      RETURNING queue_id;`, { player, queue, seconds });
  assert.equal(shifted, queue);
}

async function recruit(player) {
  let hero = null;
  if (!recruitOnly) {
    await toolbar("toggle-hero");
    await field("template-select").selectOption("1035");
    await action("recruit-hero").click();
    hero = await until("the recruited general", () => sql(
      "SELECT hero_id FROM player_hero WHERE server_id=1 AND player_id=:'player' AND template_cfg_id=1035", { player }));
    step("recruited general", { hero });
    await page.locator('[data-center-panel="hero"] .product-panel-close').click();
  }
  await openBarracksRecruit();
  const cards = role("recruit-unit-cards").getByRole("button");
  const unit = id => cards.and(page.locator(`[data-unit="${id}"]`));
  const cost = key => page.locator(`[data-recruit-resource="${key}"] strong`);
  const duration = role("recruit-order-duration");
  const queueList = role("military-recruit-queue-list");
  const row = id => queueList.locator(`[data-queue-id="${id}"]`);
  const count = field("recruit-count");
  assert.equal(await cards.count(), 12);
  await unit(12).click();
  assert.equal(await unit(12).getAttribute("aria-pressed"), "true");
  await unit(12).locator("img").evaluate(img => img.decode());
  await count.fill("1");
  const iron = Number((await cost("iron").innerText()).replaceAll(",", ""));
  const firstDuration = await duration.innerText();
  assert(iron > 0);
  await count.fill("2");
  assert.equal(await cost("iron").innerText(), (2 * iron).toLocaleString("zh-CN"));
  assert.notEqual(await duration.innerText(), firstDuration);
  await count.fill("100000");
  assert(await action("recruit").isDisabled());
  assert(await page.locator('[data-recruit-resource="food"][data-short="true"] small').isVisible());
  await action("recruit-max").click();
  assert(await action("recruit").isEnabled());
  assert.match(await role("recruit-order-maximum").innerText(), new RegExp(Number(await count.inputValue()).toLocaleString("zh-CN")));
  step("roster changes cost and duration and shows exact shortage and maximum", { units: 12 });

  await unit(1).click();
  await count.fill(String(troopCount));
  await action("recruit").click();
  const queue = await recruitReceipt(player, 1, troopCount);
  const progress = row(queue).locator("progress");
  await progress.waitFor();
  let waiting = null;
  if (recruitOnly) {
    await unit(12).click();
    await count.fill("2");
    await action("recruit").click();
    waiting = await recruitReceipt(player, 12, 2);
    await row(waiting).filter({ hasText: "等待" }).waitFor();
    assert(!(await row(waiting).locator("progress").isVisible()));
    shiftActiveRecruit(player, queue, 1500);

    await chooseServer();
    await action("login-existing").click();
    await page.locator(".main-city-toolbar").waitFor();
    await openBarracksRecruit();
    await progress.waitFor();
    await row(waiting).filter({ hasText: "等待" }).waitFor();
    const before = await progress.evaluate(el => el.value);
    assert(before >= 0.35 && before < 0.4, `must use stored start and finish after reload: ${before}`);
    await until("training meter advances with time", async () => (await progress.evaluate(el => el.value)) > before);
    await shot("barracks-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
    assert(await unit(1).isVisible() && await action("recruit").isVisible());
    await shot("barracks-portrait");
    await progress.scrollIntoViewIfNeeded();
    const phoneQueue = await progress.boundingBox();
    assert(phoneQueue && phoneQueue.x >= 0 && phoneQueue.x + phoneQueue.width <= 390);
    await shot("barracks-portrait-queue");
    await unit(12).click();
    await count.fill("3");
    assert.equal(await cost("iron").innerText(), (3 * iron).toLocaleString("zh-CN"));
    await page.setViewportSize({ width: 1600, height: 900 });
    step("active and waiting batches survive reload and meter advances", { queue, waiting, progress: before });
  }

  shiftActiveRecruit(player, queue, 172800);
  await until("scheduler credit for the new troops", () => sql(
    "SELECT queue_id FROM work_queue WHERE server_id=1 AND player_id=:'player' AND queue_id=:'queue' AND status=2", { player, queue }));
  await row(queue).waitFor({ state: "detached" });
  if (waiting) await row(waiting).locator("progress").waitFor();
  await until("newly trained soldiers on the roster", async () =>
    (await unit(1).locator("small").innerText()).includes(`城内 ${troopCount}`));
  step(waiting ? "trained troops appear and the waiting batch starts" : "trained troops appear on the roster",
    { queue, waiting, count: troopCount });
  if (formationTest) {
    await unit(12).click();
    await count.fill(String(extraTroopCount));
    await action("recruit").click();
    const extraQueue = await recruitReceipt(player, 12, extraTroopCount);
    await role("prepared-recruit-status").filter({ hasText: "募兵已受理" }).waitFor();
    await row(extraQueue).locator("progress").waitFor();
    // Keep successively completed batches in chronological, non-overlapping order.
    shiftActiveRecruit(player, extraQueue, 86400);
    await until("second unit available for the formation", async () =>
      (await unit(12).locator("small").innerText()).includes(`城内 ${extraTroopCount}`));
  }
  if (mapIntelTest) {
    await unit(7).click();
    await count.fill("10");
    await action("recruit").click();
    const scoutQueue = await recruitReceipt(player, 7, 10);
    await role("prepared-recruit-status").filter({ hasText: "募兵已受理" }).waitFor();
    await row(scoutQueue).locator("progress").waitFor();
    shiftActiveRecruit(player, scoutQueue, 43200);
    await until("trained scouts credited", async () => (await unit(7).locator("small").innerText()).includes("城内 10"));
  }
  await page.locator('[data-center-panel="military"] .product-panel-close').click();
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

async function verifyFormationPreview(player, hero) {
  const monarch = sql("SELECT hero_id FROM player_hero WHERE server_id=1 AND player_id=:'player' AND is_monarch", { player });
  assert(monarch && monarch !== hero);
  const attack = await role("march-attack-bonus").innerText();
  const defense = await role("march-defense-bonus").innerText();
  const capacity = Number((await role("march-capacity").innerText()).replace(/\D/g, ""));
  assert(capacity > 0);
  assert.match(await field("march-hero").locator(`option[value="${monarch}"]`).textContent(), /^君主\s/);
  await field("march-hero").selectOption(monarch);
  await role("march-commander-compare").filter({ hasText: /较法正.*领兵.*攻击.*防御/ }).waitFor();
  const monarchCapacity = Number((await role("march-capacity").innerText()).replace(/\D/g, ""));
  assert.notEqual(monarchCapacity, capacity);
  assert.notEqual(await role("march-attack-bonus").innerText(), attack);
  await shot("commander-compare");
  await field("march-hero").selectOption(hero);

  await action("march-inspect-hero").click();
  const fieldEffects = page.getByRole("region", { name: "带队效果" });
  await fieldEffects.waitFor();
  assert((await fieldEffects.innerText()).includes(attack));
  assert((await fieldEffects.innerText()).includes(defense));
  assert((await fieldEffects.innerText()).includes(capacity.toLocaleString("zh-CN")));
  await shot("hero-field-effects");
  await action("hero-open-formation").click();
  assert.equal(await field("march-hero").inputValue(), hero);
  assert.equal(await field("march-count").inputValue(), String(troopCount / 2));

  await field("march-unit").selectOption("12");
  await field("march-count").fill(String(extraTroopCount));
  assert.equal(await role("march-travel-time").innerText(), "0:43");
  await action("march-add-unit").click();
  assert.equal(await field("march-extra-unit").inputValue(), "1");
  assert.equal(await role("march-travel-time").innerText(), "1:12");
  assert.match(await role("march-speed").innerText(), /50.*步兵/);
  const allowedUnits = await field("march-unit").evaluate(select => Array.from(select.options)
    .filter(option => !option.disabled).map(option => option.value));
  assert(!allowedUnits.includes("1"), `duplicate infantry must be disabled: ${allowedUnits.join(",")}`);
  await field("march-extra-count").fill(String(capacity));
  assert.equal(await role("march-command-meter").getAttribute("data-short"), "true");
  assert(await action("march").isDisabled());
  await page.locator("[data-march-extra]").locator('[data-action="march-remove-unit"]').click();
  assert.equal(await role("march-travel-time").innerText(), "0:43");
  await action("march-add-unit").click();
  await page.locator("[data-march-primary]").locator('[data-action="march-remove-unit"]').click();
  assert.equal(await field("march-unit").inputValue(), "1");
  assert.equal(await field("march-count").inputValue(), "1");
  await field("march-unit").selectOption("12");
  await field("march-count").fill(String(extraTroopCount));
  await action("march-add-unit").click();
  await action("march-max").last().click();
  assert.equal(await field("march-extra-count").inputValue(), String(troopCount));
  assert.deepEqual(await role("march-command-meter").evaluate(el => [el.max, el.value]), [capacity, troopCount + extraTroopCount]);
  assert.equal(await role("march-troops-committed").innerText(), `铁骑×${extraTroopCount}、步兵×${troopCount}`);
  await action("march").and(page.locator(":enabled")).waitFor();
  step("commander swap, detail handoff, mixed capacity and slowest unit update live", { hero, monarch, capacity, monarchCapacity });
}

function trackedMarch(id) {
  return action("world-map-track-march").and(page.locator(`[data-march-id="${id}"]`));
}

function trackingPanel() {
  return page.locator('[data-center-panel="march"][data-map-tracking]');
}

async function trackMarch(id) {
  const marker = trackedMarch(id);
  await marker.waitFor();
  const box = await marker.boundingBox();
  assert(box);
  // Canvas markers keep moving between animation frames, so use the sampled hit area.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const panel = trackingPanel();
  await panel.locator(`[data-role="march-info-card"][data-march-id="${id}"]`).waitFor();
  assert(await role("world-map-layer").isVisible());
  return panel;
}

async function selectMapTile(x, y) {
  await field("jump-x").fill(String(x));
  await field("jump-y").fill(String(y));
  await action("world-map-jump").click();
  const canvas = role("world-map-canvas");
  const box = await canvas.boundingBox();
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await role("world-map-detail").filter({ hasText: "普通野地" }).waitFor();
}

async function verifyScouting(x, y, player, hero) {
  const tx = x + 1;
  const monarch = sql("SELECT hero_id FROM player_hero WHERE server_id=1 AND player_id=:'player' AND is_monarch", { player });
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap();
  await selectMapTile(tx, y);
  const detail = role("world-map-detail");
  const sheet = await detail.boundingBox();
  assert(sheet && sheet.width >= 365 && sheet.y >= 400 && sheet.height <= 445, JSON.stringify(sheet));
  assert.match(await role("map-tile-owner").innerText(), /平地.*无主/s);
  assert.equal(await role("map-scout-status").innerText(), "尚未侦察");
  await shot("map-tile-unscouted-mobile");

  for (const [commander, amount, recall] of [[monarch, 1, true], [hero, 10, false]]) {
    await detail.locator('[data-march-purpose="2"]').click();
    assert.equal(await field("march-purpose").inputValue(), "2");
    await field("march-hero").selectOption(commander);
    await field("march-unit").selectOption("7");
    await field("march-count").fill(String(amount));
    await action("march").click();
    const id = await until("new scout march", () => sql(`
      SELECT m.march_id FROM march_order m JOIN field_army a USING(server_id,army_id)
      WHERE m.server_id=1 AND a.owner_player_id=:'player' AND :'commander'=ANY(a.hero_ids)
        AND m.to_x=:'tx' AND m.to_y=:'y' AND m.purpose=2 AND m.status=1`, { player, commander, tx, y }));
    await openMap();
    const panel = await trackMarch(id);
    await role("map-tracking-time").filter({ hasText: /^出征 · \d+:\d{2}$/ }).waitFor();
    assert(await panel.getByRole("progressbar").isVisible());
    if (recall) {
      await panel.locator('[data-action="march-info-recall"]').click();
      await role("map-tracking-feedback").filter({ hasText: /已召回/ }).waitFor();
      await role("map-tracking-time").filter({ hasText: "已归队" }).waitFor();
      assert.equal(sql("SELECT status FROM march_order WHERE server_id=1 AND march_id=:'id'", { id }), "4");
      assert.equal(sql("SELECT count(*) FROM scout_report WHERE server_id=1 AND player_id=:'player'", { player }), "0");
      await panel.locator('[data-action="march-info-view-dest"]').click();
      await detail.filter({ hasText: "普通野地" }).waitFor();
    } else {
      await shot("map-tracking-mobile");
      await panel.locator('[data-action="march-info-view-dest"]').click();
      await role("map-scout-status").filter({ hasText: "侦察进行中" }).waitFor();
      await role("world-map-scout").filter({ hasText: /2 级情报.*守军 40 人/s }).waitFor({ timeout: 50000 });
      await shot("map-tile-scouted-mobile");
      await until("scout returns to its origin", () => sql(
        `SELECT m.march_id FROM march_order m JOIN player_hero h ON h.server_id=m.server_id AND h.hero_id=:'commander'
         WHERE m.server_id=1 AND m.march_id=:'id' AND m.status=4 AND h.status=1`, { id, commander }), 45000);
      assert.equal(sql("SELECT tier FROM scout_report WHERE server_id=1 AND player_id=:'player' AND x=:'tx' AND y=:'y'", { player, tx, y }), "2");
      step("scouting was recalled once and then produced a report at the exact tile", { id, tile: [tx, y] });
    }
  }
  await action("world-map-close").click();
  await page.setViewportSize({ width: 1600, height: 900 });
}

async function verifyBattle(x, y, player, hero) {
  await observeCanvas();
  await toolbar("toggle-military");
  await action("show-march-view").click();
  if (mapIntelTest) {
    assert.match(await role("march-destination-name").innerText(), /普通野地.*1 级/);
    assert.equal(await field("to-x").inputValue(), String(x + 1));
  } else {
    assert.equal(await role("march-destination-name").innerText(), "请选择目的地");
    assert(await action("march").isDisabled());
    await action("march-pick-map").click();
    await role("world-map-canvas").waitFor({ state: "visible" });
    await action("world-map-close").click();
  }
  await action("close-military-panel").click();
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
  assert.equal(await field("march-purpose").inputValue(), "4");
  assert.match(await role("march-destination-name").innerText(), /普通野地.*1 级/);
  assert.match(await role("march-destination-detail").innerText(), new RegExp(`\\(${x + 1}, ${y}\\)`));
  if (!mapIntelTest) assert(await role("march-form-readonly-strip").isHidden());
  await field("march-hero").selectOption(hero);
  await role("march-capacity").filter({ hasText: "领兵上限" }).waitFor();
  await role("march-force-cost").filter({ hasText: /^10 \/ \d+ 可用$/ }).waitFor();
  const initialForce = Number(sql("SELECT current_force FROM hero_march_force WHERE server_id=1 AND hero_id=:'hero'", { hero }));
  assert(initialForce >= 10);
  const unavailableUnit = formationTest ? "2" : "12";
  await field("march-unit").selectOption(unavailableUnit);
  assert.equal(await role("march-travel-time").innerText(), formationTest ? "0:36" : "0:43");
  assert(await action("recruit-for-march").isVisible());
  assert(await action("march").isDisabled());
  await field("march-unit").selectOption("1");
  await role("march-distance").filter({ hasText: "1 格" }).waitFor();
  assert.equal(await role("march-travel-time").innerText(), "1:12");
  assert.match(await role("march-arrival-time").innerText(), /\d{2}:\d{2}:\d{2}/);
  await page.locator(".march-coordinate-editor summary").click();
  await field("to-x").fill(String(x + 2));
  assert.equal(await role("march-destination-name").innerText(), `(${x + 2}, ${y})`);
  assert.equal(await role("march-travel-time").innerText(), "2:24");
  await action("march-pick-map").click();
  await role("world-map-canvas").waitFor({ state: "visible" });
  await field("jump-x").fill(String(x + 1));
  await field("jump-y").fill(String(y));
  await action("world-map-jump").click();
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await detail.locator('[data-action="world-map-march"][data-march-purpose="4"]').click();
  assert.match(await role("march-destination-name").innerText(), /普通野地.*1 级/);
  if (mapIntelTest) await field("march-hero").selectOption(hero);
  assert(await field("to-x").isHidden());
  await field("march-count").fill(String(troopCount + 1));
  assert(await action("march").isDisabled());
  assert.equal(await role("march-troop-meter").getAttribute("data-short"), "true");
  await field("march-count").fill(String(troopCount / 2));
  assert.equal(await role("march-troop-meter").evaluate(el => el.value), 0.5);
  if (formationTest) await verifyFormationPreview(player, hero);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
  await action("march-max").first().click();
  assert.equal(await field("march-count").inputValue(), String(formationTest ? extraTroopCount : troopCount));
  const mobileOrder = await role("march-order").boundingBox();
  assert(mobileOrder && mobileOrder.x >= 0 && mobileOrder.x + mobileOrder.width <= 390);
  if (formationTest) {
    const secondRow = await page.locator("[data-march-extra]").boundingBox();
    assert(secondRow && secondRow.x >= 0 && secondRow.x + secondRow.width <= 390);
  }
  await shot("dispatch-portrait");
  await action("march").scrollIntoViewIfNeeded();
  await shot("dispatch-portrait-confirm");
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForFunction(() => Math.abs(document.querySelector("#city-stage").getBoundingClientRect().width - 1600) < 2);
  await shot("dispatch-desktop");
  step("named target, selected force, route forecast and commander are visible on desktop and portrait");
  assert.equal(await field("march-hero").inputValue(), hero);
  await action("march").click();
  const march = await until("the submitted march", () => sql(`
    SELECT m.march_id FROM march_order m JOIN field_army a USING(server_id,army_id)
    WHERE m.server_id=1 AND a.owner_player_id=:'player' AND :'hero'=ANY(a.hero_ids)
      AND m.to_x=:'tx' AND m.to_y=:'ty' AND m.purpose=4 AND m.status=1;`, { player, hero, tx:x + 1, ty:y }));
  step("dispatched from selected tile", { march, hero, target: [x + 1, y] });
  if (formationTest) {
    const stacks = sql(`SELECT string_agg(format('%s:%s', t.unit_cfg_id, t.count), ',' ORDER BY t.unit_cfg_id)
      FROM army_troop t JOIN march_order m USING(server_id,army_id)
      WHERE m.server_id=1 AND m.march_id=:'march'`, { march });
    assert.equal(stacks, `1:${troopCount},12:${extraTroopCount}`);
    step("mixed formation persisted as two field army stacks", { stacks });
  }
  const [departure, arrival, purpose] = sql(`SELECT floor(extract(epoch FROM depart_at)*1000)::bigint,
    floor(extract(epoch FROM arrive_at)*1000)::bigint, purpose FROM march_order WHERE server_id=1 AND march_id=:'march'`,
    { march }).split("|").map(Number);
  assert.equal(arrival - departure, 72000);
  assert.equal(purpose, 4);
  assert.equal(Number(sql("SELECT current_force FROM hero_march_force WHERE server_id=1 AND hero_id=:'hero'", { hero })), initialForce - 10);
  await openMap();
  assert.match(await role("world-map-status").innerText(), /行军\s*1\s*条/);
  if (mapIntelTest) {
    const tracking = await trackMarch(march);
    assert(await tracking.locator('[data-action="march-info-recall"]').isEnabled());
    await shot("map-tracking-desktop");
  }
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
  const survivorsByUnit = JSON.parse(sql(`SELECT coalesce(jsonb_object_agg(t.unit_cfg_id,t.count),'{}')
    FROM army_troop t JOIN march_order m USING(server_id,army_id)
    WHERE m.server_id=1 AND m.march_id=:'march'`, { march }));
  const survivors = Object.values(survivorsByUnit).reduce((sum, count) => sum + count, 0);
  assert(survivors > 0);
  const saved = JSON.parse(sql(`SELECT detail FROM battle_report
    WHERE server_id=1 AND report_id=:'report' AND attacker_player_id=:'player'`, { report, player }));
  assert.equal(String(saved.MarchID), march);
  assert.equal(saved.OccupyResult, "occupied");
  assert(saved.Loot.Food > 0 && saved.Loot.HeroExp > 0);
  const rewardBefore = Number(sql("SELECT exp FROM player_hero WHERE server_id=1 AND hero_id=:'hero'", { hero }));
  const walletBefore = Number(sql("SELECT food FROM player_wallet WHERE server_id=1 AND player_id=:'player'", { player }));
  assert(sql("SELECT march_id FROM march_loot WHERE server_id=1 AND march_id=:'march'", { march }));
  let firstRound;
  if (mapIntelTest) {
    await role("map-tracking-time").filter({ hasText: /^返程 · \d+:\d{2}$/ }).waitFor();
    await role("map-tracking-percent").filter({ hasText: /\d+%/ }).waitFor();
    await shot("map-tracking-returning");
    await trackingPanel().locator('[data-action="march-info-replay-battle-report"]').click();
    await role("replay-caption").waitFor();
    assert(await role("world-map-layer").isHidden());
    firstRound = await role("replay-caption").innerText();
  } else {
    await action("world-map-close").click();
    firstRound = await openReport(report);
  }
  const own = role("battle-result-side").and(page.locator('[data-side="attacker"]'));
  assert.equal(await role("battle-result-title").innerText(), "战斗胜利");
  const sent = troopCount + extraTroopCount;
  assert.equal(await own.locator('[data-role="battle-losses"]').innerText(), String(sent - survivors));
  assert.equal(await own.locator('[data-role="battle-survivors"]').innerText(), String(survivors));
  assert.deepEqual(await own.locator("progress").evaluate(el => [el.max, el.value]), [sent, survivors]);
  assert.equal(await role("battle-occupation").innerText(), "已占领");
  assert.match(await role("battle-rewards").innerText(), new RegExp(`粮食\\s*\\+${saved.Loot.Food}`));
  await role("battle-return-status").filter({ hasText: /战利品归队后入账/ }).waitFor();
  assert.equal(await role("battle-outcome").evaluate(node => node.parentElement.firstElementChild === node), true);
  await action("open-battlefield").click();
  await detail.filter({ hasText: "己方" }).waitFor();
  assert((await detail.innerText()).includes(`(${x + 1}, ${y})`));
  const owner = sql(`SELECT c.player_id FROM map_cell m JOIN player_city c ON (m.server_id,m.owner_city_id)=(c.server_id,c.city_id)
    WHERE m.server_id=1 AND m.x=:'tx' AND m.y=:'y'`, { tx:x + 1, y });
  assert.equal(owner, player);
  if (mapIntelTest) {
    assert.equal(await role("world-map-back").innerText(), "返回战报");
    assert(await detail.getByRole("button", { name: "采集宝物" }).isVisible());
    assert.equal(await detail.locator('[data-march-purpose="4"]').count(), 0);
    await role("map-battle-return").filter({ hasText: "本战部队返程中" }).waitFor();
    assert(await role("world-map-scout").isVisible());
    const tracking = await trackMarch(march);
    await tracking.locator('[data-action="close-panel"]').click();
    assert(await role("world-map-layer").isVisible());
    await action("world-map-close").click();
    await role("battle-outcome").waitFor();
    await action("open-battlefield").click();
    await role("map-battle-return").filter({ hasText: "本战部队返程中" }).waitFor();
    await action("world-map-zoom-in").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("map-battlefield-returning-mobile");
  }
  await shot("battlefield-owned");
  if (!mapIntelTest) {
    await action("world-map-close").click();
    await shot("battle-report-returning");
  }
  step("report headline, losses, pending loot and battlefield ownership match settlement", { report, survivors, owner, loot: saved.Loot });

  await until("survivors credited to the originating city", () => sql(`SELECT m.march_id FROM march_order m
    JOIN city_troop t ON (t.server_id,t.city_id)=(m.server_id,m.origin_city_id)
    WHERE m.server_id=1 AND m.march_id=:'march' AND m.status=4 AND t.unit_cfg_id=1 AND t.count=:'survivors'`,
    { march, survivors: survivorsByUnit[1] }), returnEnd - Date.now() + 20000);
  if (formationTest) {
    const returned = Number(sql(`SELECT coalesce(sum(t.count),0) FROM city_troop t
      JOIN march_order m ON (t.server_id,t.city_id)=(m.server_id,m.origin_city_id)
      WHERE m.server_id=1 AND m.march_id=:'march' AND t.unit_cfg_id=12`, { march }));
    assert.equal(returned, survivorsByUnit[12] ?? 0);
  }
  assert.equal(sql("SELECT march_id FROM march_loot WHERE server_id=1 AND march_id=:'march'", { march }), "");
  assert.equal(Number(sql("SELECT exp FROM player_hero WHERE server_id=1 AND hero_id=:'hero'", { hero })), rewardBefore + saved.Loot.HeroExp);
  assert(Number(sql("SELECT food FROM player_wallet WHERE server_id=1 AND player_id=:'player'", { player })) >= walletBefore + saved.Loot.Food);
  if (mapIntelTest) {
    await role("map-battle-return").filter({ hasText: "本战部队已归队" }).waitFor();
    const camera = await role("world-map-coords").innerText();
    await shot("map-battlefield-returned-mobile");
    await action("world-map-close").click();
    await action("open-battlefield").click();
    await role("map-battle-return").filter({ hasText: "本战部队已归队" }).waitFor();
    assert.equal(await role("world-map-coords").innerText(), camera);
    await action("world-map-close").click();
    await page.setViewportSize({ width: 1600, height: 900 });
    step("battlefield preserved camera, scout history, ownership and confirmed return on mobile", { report });
  }
  await role("battle-return-status").filter({ hasText: "战利品已入账" }).waitFor();
  assert.equal(await role("replay-caption").innerText(), firstRound);
  await shot("battle-report-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await action("back-to-report-list").waitFor();
  await page.waitForFunction(() => document.querySelector("#city-stage").getBoundingClientRect().height > 700);
  assert(await role("report-list").isHidden());
  const mobileReport = await page.locator('[data-center-panel="battle-report"]').boundingBox();
  assert(mobileReport && mobileReport.x >= 0 && mobileReport.width >= 360 && mobileReport.x + mobileReport.width <= 390,
    `battle report must use the available phone width: ${JSON.stringify(mobileReport)}`);
  const mobileSettlement = await role("battle-return-status").boundingBox();
  assert(mobileSettlement && mobileSettlement.y + mobileSettlement.height <= mobileReport.y + mobileReport.height,
    "the winner, rewards and settlement status must fit the phone's first view");
  await shot("battle-report-portrait");
  await action("back-to-report-list").click();
  assert(await role("report-list").isVisible() && await role("battle-outcome").isHidden());
  await role("report-list").locator(`li[data-report-id="${report}"]`).click({ position: { x: 4, y: 4 } });
  await role("battle-return-status").filter({ hasText: "战利品已入账" }).waitFor();
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForFunction(() => Math.abs(document.querySelector("#city-stage").getBoundingClientRect().width - 1600) < 2);
  await action("open-battlefield").click();
  await until("the completed route to leave the stationary world map",
    async () => /行军\s*0\s*条/.test(await role("world-map-status").innerText()));
  step("survivors returned and route cleared", { march, survivors });
  await action("world-map-close").click();
  const rounds = saved.Rounds;
  assert(rounds.length >= 2, "settlement must contain multiple real rounds");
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
  assert.match(await role("battle-return-status").innerText(), /战利品已入账/);
  assert.equal(await role("battle-occupation").innerText(), "已占领");
  step("same report reopened after reload and login", { report });
}

async function verifyFieldEconomy(x, y, player, hero) {
  await page.setViewportSize({ width: 390, height: 844 });
  await action("open-battlefield").click();
  await role("world-map-detail").getByRole("button", { name: "采集宝物" }).click();
  const dashboard = role("field-dashboard");
  await dashboard.waitFor();
  const selector = field("gather-hero");
  const heroOption = selector.locator('option[value="' + hero + '"]');
  await until("idle commander in gather roster", async () => await heroOption.count() && await heroOption.isEnabled());
  await selector.selectOption(hero);
  const heroName = await heroOption.innerText();
  const bounds = await dashboard.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  assert.deepEqual(await role("field-capacity").evaluate(el => [el.value, el.max]), [1, 3]);
  assert.match(await role("field-bonuses").innerText(), /粮食产量\s*\+5%/);
  assert.match(await role("field-bonuses").innerText(), /木材产量\s*\+5%/);
  assert.match(await dashboard.locator(".field-gather-plan").innerText(), /消耗粮食\s*500/);
  await shot("field-setup-mobile");

  const params = { player, x, y };
  const wallet = () => Number(sql("SELECT food FROM player_wallet WHERE server_id=1 AND player_id=:'player'", params));
  const treasure = () => Number(sql("SELECT quantity FROM player_item WHERE server_id=1 AND player_id=:'player' AND item_cfg_id=2101", params));
  const foodBefore = wallet();
  const treasureBefore = treasure();
  assert(foodBefore >= 500);
  await action("start-gather").click();
  const active = dashboard.locator("[data-field-gather]");
  await active.waitFor();
  assert((await active.innerText()).includes(heroName));
  const progress = active.locator("progress");
  const gather = await active.getAttribute("data-field-gather");
  assert.equal(sql(`SELECT hero_id, EXTRACT(EPOCH FROM finish_at-start_at)::int FROM field_gather
    WHERE server_id=1 AND player_id=:'player' AND gather_id=:'gather' AND x=:'x' AND y=:'y' AND status=1`,
  { ...params, gather }), hero + "|3600");
  assert(wallet() <= foodBefore - 498);
  assert(await action("claim-gather").isDisabled());
  assert.equal(await progress.evaluate(el => el.value), 0);
  const advanceGather = minutes => {
    assert.equal(sql(`UPDATE field_gather SET start_at=start_at-(:'minutes' || ' minutes')::interval,
      finish_at=finish_at-(:'minutes' || ' minutes')::interval
      WHERE server_id=1 AND player_id=:'player' AND gather_id=:'gather' AND status=1 RETURNING gather_id`,
    { ...params, gather, minutes }), gather);
  };
  advanceGather(30);
  await page.setViewportSize({ width: 1600, height: 900 });
  await chooseServer();
  await action("login-existing").click();
  await page.locator(".main-city-toolbar").waitFor();
  await toolbar("toggle-world");
  await page.locator('[data-world-tab="fields"]').click();
  await progress.waitFor();
  const half = await progress.evaluate(el => el.value);
  assert(half >= 50 && half <= 53);
  assert(await action("claim-gather").isDisabled());
  await shot("field-progress-desktop");

  advanceGather(31);
  await action("refresh-fields").click();
  await role("gather-state").filter({ hasText: "可以领取" }).waitFor();
  assert.equal(await progress.evaluate(el => el.value), 100);
  const beforeClaim = wallet();
  await page.setViewportSize({ width: 390, height: 844 });
  await action("claim-gather").click();
  const receipt = role("field-receipt");
  await receipt.waitFor();
  assert.match(await receipt.innerText(), /粮食 \+120/);
  assert.match(await receipt.innerText(), /南海珍珠 ×1/);
  assert.equal(sql("SELECT status FROM field_gather WHERE server_id=1 AND player_id=:'player' AND gather_id=:'gather'", { ...params, gather }), "2");
  assert.equal(treasure(), treasureBefore + 1);
  assert(wallet() >= beforeClaim + 120);
  await shot("field-receipt-mobile");

  await action("locate-owned-field").click();
  const mapBack = role("world-map-back");
  assert.equal(await mapBack.innerText(), "返回野地管理");
  await role("world-map-detail").filter({ hasText: `(${x}, ${y})` }).waitFor();
  await mapBack.click();
  assert(await receipt.isVisible());
  page.once("dialog", dialog => dialog.accept());
  await action("abandon-field").click();
  await role("owned-fields-summary").filter({ hasText: "尚未占领野地" }).waitFor();
  assert.equal(sql("SELECT owner_city_id IS NULL FROM map_cell WHERE server_id=1 AND x=:'x' AND y=:'y'", params), "t");
  assert.equal(await role("field-capacity").evaluate(el => el.value), 0);
  assert(await role("field-bonuses").isHidden());
  step("field income, chosen commander, restored progress, credited reward and abandonment verified", { gather, progress: half, hero, x, y });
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
  if (civicOnly) {
    await verifyCityCivic(player);
  } else if (outerOnly) {
    await verifyOuterCity(player);
  } else if (academyOnly) {
    await verifyCourtyardUpgrade(player);
    await verifyCourtyardGrowth(player);
    await verifyAcademy(player);
  } else if (marketOnly) {
    await verifyCourtyardUpgrade(player);
    await verifyCourtyardGrowth(player);
    await verifyMarket(player, x, y);
  } else if (wallOnly) {
    await verifyCourtyardUpgrade(player);
    await verifyCourtyardGrowth(player);
    await verifyWall(player);
  } else {
    if (fieldGatherTest) {
      // Reserve the gathering fee in the disposable fixture after the extra recruit and scouting costs.
      sql("UPDATE player_wallet SET food=food+500 WHERE server_id=1 AND player_id=:'player'", { player });
    }
    await verifyCourtyardUpgrade(player);
    if (!recruitOnly) await inspectFirstCityPanels();
    await verifyCourtyardGrowth(player);
    const hero = await recruit(player);
    if (mapIntelTest) await verifyScouting(x, y, player, hero);
    if (!recruitOnly) await verifyBattle(x, y, player, hero);
    if (fieldGatherTest) await verifyFieldEconomy(x + 1, y, player, hero);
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
