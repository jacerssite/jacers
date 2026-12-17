// — Vslxped
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import { JSDOM, VirtualConsole } from "jsdom";
import { build } from "vite";
import { DEFAULT_GAME_CONFIG, validateUpdateLog } from "../server/game-data.mjs";
import { TRUSTED_LEVEL_REWARDS } from "../server/reward-events.mjs";
import { getSuspiciousPlayerMutation } from "../server/player-progress.mjs";

let clientScript;
let siteStyles;
before(async () => {
  const output = await build({ configFile: false, logLevel: "silent", build: { write: false, minify: false } });
  const bundle = Array.isArray(output) ? output[0] : output;
  clientScript = bundle.output.find((item) => item.type === "chunk" && item.isEntry).code;
  siteStyles = await readFile(new URL("../src/style.css", import.meta.url), "utf8");
});

async function createPage(overrides = {}, initialStorage = {}, pageUrl = "https://test.example/") {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => errors.push(error.message));
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: pageUrl, runScripts: "outside-only", pretendToBeVisual: true, virtualConsole,
  });
  const { window } = dom;
  window.Headers = Headers;
  window.TextEncoder = TextEncoder;
  window.structuredClone = structuredClone;
  window.localStorage.setItem("orbit-music-muted", "true");
  Object.entries(initialStorage).forEach(([key, value]) => window.localStorage.setItem(key, value));
  window.fetch = async (url, init = {}) => {
    const path = new URL(url, window.location.href).pathname;
    const method = init.method ?? "GET";
    const override = overrides[`${method} ${path}`] ?? overrides[path];
    const defaults = {
      "/api/auth/session": { user: null },
      "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [] },
      "/api/game-config": { config: DEFAULT_GAME_CONFIG },
      "/api/levels": { levels: [] },
      "/api/presence": { users: [], truncated: false },
      "/api/leaderboard": { entries: [] },
      "/api/messages": { messages: [] },
      "/api/account/profile": { role: "player", nextUsernameChangeAt: null, hasRecoveryCode: true, recoveryCodeCreatedAt: null },
      "/api/presence/heartbeat": null,
    };
    const result = override === undefined ? defaults[path] : typeof override === "function" ? await override({ url, init }) : override;
    if (result === null) return new Response(null, { status: 204 });
    if (result === undefined) return Response.json({ error: `Unexpected test request: ${path}` }, { status: 404 });
    return Response.json(result.json ?? result, { status: result.status ?? 200 });
  };
  window.eval(clientScript);
  return { dom, window, document: window.document, errors };
}

async function waitFor(condition, message, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await delay(10);
  }
  assert.fail(message);
}

function clickButton(document, name) {
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === name);
  assert.ok(button, `Could not find button: ${name}`);
  assert.equal(button.disabled, false, `Button is disabled: ${name}`);
  button.click();
}

test("client normal, secret, and prestige routes match the stable server reward indices", async () => {
  const { dom, document } = await createPage({
    "/api/auth/session": { user: { id: "owner1", username: "Owner", role: "owner" } },
  });
  const readRouteNames = () => [...document.querySelectorAll(".level-button")].map((button) => { const span = button.querySelector("span").cloneNode(true); span.querySelectorAll("em").forEach((tag) => tag.remove()); return span.textContent; }).map((text) => text.replace(/^(?:\d+|\?{2})\s*/, ""));
  const expectedNames = (indices) => indices.map((index) => TRUSTED_LEVEL_REWARDS[index].name);
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(document, "All missions");
    await waitFor(() => document.querySelectorAll(".level-button").length === 20, "Normal route list did not load");
    assert.deepEqual(readRouteNames(), expectedNames([
      ...Array.from({ length: 12 }, (_, index) => index),
      18, 19,
      ...Array.from({ length: 6 }, (_, index) => index + 30),
    ]));
    document.querySelector(".secret-gate").click();
    await waitFor(() => document.querySelectorAll(".level-button").length === 4, "Secret route list did not load");
    assert.deepEqual(readRouteNames(), expectedNames([12, 16, 17, 20]));
    clickButton(document, "Mission select");
    const prestigePlanet = [...document.querySelectorAll("button")].find((button) => button.textContent.startsWith("Fly to prestige planet"));
    assert.ok(prestigePlanet, "Prestige planet control did not load");
    prestigePlanet.click();
    await waitFor(() => document.querySelectorAll(".level-button").length === 23, "Prestige route list did not load");
    assert.deepEqual(readRouteNames(), expectedNames([
      13, 14, 15,
      ...Array.from({ length: 20 }, (_, index) => index + 36),
    ]));
    document.querySelector(".secret-gate").click();
    await waitFor(() => document.querySelectorAll(".level-button").length === 3, "Prestige secret route list did not load");
    assert.deepEqual(readRouteNames(), expectedNames([21, 22, 23]));
  } finally {
    dom.window.close();
  }
});

test("home screen shows Winter Orbit and the Christmas update when the event is active", async () => {
  const { dom, document } = await createPage({
    "/api/settings": {
      goldenTimeLimitMs: 60000,
      rouletteTiers: [],
      updateLog: [{ date: "2026-12-01", title: "Christmas Update", body: "Winter Orbit is here." }],
      holidayEvent: { christmasEnabled: true },
    },
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    const holidayButton = document.querySelector(".holiday-tree-button");
    assert.ok(holidayButton, "Bottom-left Winter Orbit button should be present");
    assert.equal(holidayButton.hidden, false);
    assert.equal(holidayButton.closest(".menu-actions"), null);
    clickButton(document, "Updates");
    await waitFor(() => document.querySelector(".update-log-screen"), "Update log did not open");
    assert.match(document.querySelector(".credits-updates").textContent, /Christmas Update/);
    assert.match(document.querySelector(".credits-updates").textContent, /Winter Orbit is here/);
  } finally {
    dom.window.close();
  }
});

test("an empty shared-route response preserves cached routes and warns on the home screen", async () => {
  const cachedRoute = {
    name: "Cached Observatory",
    briefing: "A restored shared route.",
    length: 10,
    asteroids: [2, 5],
    walls: [3],
    enemies: [7],
    spikes: [],
    gravity: [],
    customId: "shared-route-1",
    localOnly: false,
  };
  const { dom, document, window } = await createPage({}, {
    "orbit-global-level-cache": JSON.stringify([cachedRoute]),
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    await waitFor(() => document.querySelector(".account-sync-warning"), "Missing shared routes should warn the player");
    assert.match(document.querySelector(".account-sync-warning").textContent, /cached routes were kept/i);
    clickButton(document, "All missions");
    await waitFor(
      () => [...document.querySelectorAll(".level-button")].some((button) => button.textContent.includes(cachedRoute.name)),
      "Cached shared route was not available in mission select",
    );
    assert.deepEqual(JSON.parse(window.localStorage.getItem("orbit-global-level-cache")), [cachedRoute]);
  } finally {
    dom.window.close();
  }
});

test("main menus, customization, settings, and a mission respond to player actions", async () => {
  const { dom, document, window, errors } = await createPage();
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    await delay(30);
    clickButton(document, "Customization");
    const color = document.querySelectorAll(".ship-color-choice:not([disabled])")[1];
    assert.ok(color);
    color.click();
    // The preview names the chosen color instead of showing a raw code.
    assert.match(document.querySelector(".ship-preview small").textContent, /Starter color \d+ · .+ trail/);
    assert.equal(document.querySelector(".ship-color-choice.selected"), color);
    assert.ok(window.localStorage.getItem("orbit-ship-color"));
    clickButton(document, "Back");
    clickButton(document, "Flight settings");
    const reduced = [...document.querySelectorAll("label")].find((label) => label.textContent.includes("Reduced effects")).querySelector("input");
    reduced.click();
    assert.equal(window.localStorage.getItem("orbit-reduced-effects"), "true");
    clickButton(document, "Back");
    clickButton(document, "Power-up shop");
    clickButton(document, "Main menu");
    clickButton(document, "Credits");
    clickButton(document, "Back");
    clickButton(document, "All missions");
    document.querySelector(".level-button:not([disabled])").click();
    assert.ok(document.querySelector(".game-frame"));
    window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "ArrowRight", key: "ArrowRight" }));
    clickButton(document, "Exit");
    assert.ok(document.querySelector(".level-menu"));
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("phone viewport and held touch controls support mission movement", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
  const { dom, document, window } = await createPage();
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(document, "All missions");
    document.querySelector(".level-button:not([disabled])").click();
    await waitFor(() => document.querySelector(".game-frame"), "Mission did not start");
    const right = document.querySelector('.control-button[aria-label="Hold to move right"]');
    assert.ok(right, "A clearly labeled touch-and-hold direction control should be available");
    const player = document.querySelector(".player");
    const readX = () => Number(player.style.transform.match(/translate\((-?[\d.]+)px/)?.[1]);
    const startingX = readX();
    const pointerDown = new window.Event("pointerdown", { bubbles: true, cancelable: true });
    Object.defineProperty(pointerDown, "pointerId", { value: 1 });
    right.dispatchEvent(pointerDown);
    await waitFor(() => readX() > startingX + 8, "Holding a touch direction did not move the ship");
    const releasedX = readX();
    const pointerUp = new window.Event("pointerup", { bubbles: true });
    Object.defineProperty(pointerUp, "pointerId", { value: 1 });
    right.dispatchEvent(pointerUp);
    await delay(80);
    assert.equal(readX(), releasedX, "Releasing the touch direction should stop horizontal movement");
  } finally {
    dom.window.close();
  }
});

function pointerEvent(window, type, pointerId = 1) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  return event;
}

async function startFirstMission(document) {
  await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
  clickButton(document, "All missions");
  document.querySelector(".level-button:not([disabled])").click();
  await waitFor(() => document.querySelector(".game-frame"), "Mission did not start");
}

test("the touch jump button lifts the ship as soon as it is pressed", async () => {
  const { dom, document, window, errors } = await createPage();
  try {
    await startFirstMission(document);
    const player = document.querySelector(".player");
    const readY = () => Number(player.style.transform.match(/translate\(-?[\d.]+px, (-?[\d.]+)px/)?.[1]);
    const floorY = readY();
    const jumpButton = document.querySelector('.control-button[aria-label="Jump"]');
    assert.ok(jumpButton, "A touch jump control should be available");
    jumpButton.dispatchEvent(pointerEvent(window, "pointerdown"));
    await waitFor(() => readY() < floorY - 10, "Pressing the touch jump button (without releasing) did not lift the ship");
    jumpButton.dispatchEvent(pointerEvent(window, "pointerup"));
    jumpButton.dispatchEvent(new window.MouseEvent("click", { bubbles: true, detail: 1 }));
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("a jump pressed just before landing is remembered and fires on touchdown", async () => {
  const { dom, document, window, errors } = await createPage();
  try {
    await startFirstMission(document);
    const player = document.querySelector(".player");
    const readY = () => Number(player.style.transform.match(/translate\(-?[\d.]+px, (-?[\d.]+)px/)?.[1]);
    const floorY = readY();
    const pressJump = () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "Space", key: " " }));
      window.dispatchEvent(new window.KeyboardEvent("keyup", { code: "Space", key: " " }));
    };
    pressJump();
    await delay(150);
    pressJump();
    let lastY = readY();
    await waitFor(() => {
      const y = readY();
      const falling = y > lastY;
      lastY = y;
      return falling && y > floorY - 60 && y < floorY;
    }, "The ship never fell back toward the floor", 3000);
    pressJump();
    // Out of jumps, the ship can only climb this high again if the early press was kept for touchdown;
    // otherwise it lands and stays on the floor.
    await waitFor(() => readY() < floorY - 100, "The jump pressed just before landing was dropped", 900);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("power-ups have configurable keyboard shortcuts that activate inventory and stay visible in game", async () => {
  const config = structuredClone(DEFAULT_GAME_CONFIG);
  config.powerupRules.oneActiveAtATime = false;
  const inventory = { shield: 2, boost: 2, rapid: 2, cannon: 2, star: 0 };
  const { dom, document, window, errors } = await createPage({
    "/api/game-config": { config },
  }, {
    "orbit-powerups": JSON.stringify(inventory),
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(document, "Flight settings");
    const bindingFor = (label) => [...document.querySelectorAll(".custom-controls-settings .control-binding")]
      .find((button) => button.querySelector(".control-binding-label")?.textContent === label);
    const keyFor = (label) => bindingFor(label)?.querySelector(".control-binding-key")?.textContent;
    const shieldBinding = bindingFor("Use Shield power-up");
    assert.ok(shieldBinding, "Shield shortcut should be listed in keyboard controls");
    assert.equal(keyFor("Use Shield power-up"), "1");
    assert.equal(keyFor("Move left"), "← Left", "Arrow keys read as arrows, not 'Arrowleft'");
    for (const [label, key] of [
      ["Use Boost power-up", "2"],
      ["Use Rapid Fire power-up", "3"],
      ["Use Cannon power-up", "4"],
    ]) {
      assert.equal(keyFor(label), key);
    }

    shieldBinding.click();
    assert.equal(keyFor("Use Shield power-up"), "Press a key…");
    window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "Digit5", key: "5" }));
    assert.equal(JSON.parse(window.localStorage.getItem("orbit-controls")).useShield, "digit5");
    assert.equal(keyFor("Use Shield power-up"), "5");

    clickButton(document, "Back");
    clickButton(document, "All missions");
    document.querySelector(".level-button:not([disabled])").click();
    await waitFor(() => document.querySelector(".game-frame"), "Mission did not start");
    assert.match(document.querySelector(".controls-key-hint").textContent, /Shield 5 · Boost 2 · Rapid Fire 3 · Cannon 4/);
    for (const [key, kind] of [["Digit5", "shield"], ["Digit2", "boost"], ["Digit3", "rapid"], ["Digit4", "cannon"]]) {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { code: key, key: key.slice(-1) }));
      const currentInventory = JSON.parse(window.localStorage.getItem("orbit-powerups"));
      assert.equal(currentInventory[kind], inventory[kind] - 1, `${kind} shortcut should use its inventory`);
      window.dispatchEvent(new window.KeyboardEvent("keyup", { code: key, key: key.slice(-1) }));
      assert.match(document.querySelector(`.hud-power.${kind}`).textContent, new RegExp(`\\(${key.slice(-1)}\\)`));
    }
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("holiday ships and named trails use distinct recognizable preview art", async () => {
  const requirementsPage = await createPage({}, {
    "orbit-claims": "200",
    "orbit-enemies-killed": "0",
    "orbit-christmas-unlock-trail-21": "1",
    "orbit-christmas-unlock-trail-22": "1",
    "orbit-christmas-unlock-trail-23": "1",
  });
  try {
    await waitFor(() => requirementsPage.document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(requirementsPage.document, "Customization");
    await waitFor(() => requirementsPage.document.querySelector(".customization-screen"), "Customization did not open");
    const trailCard = (index) => requirementsPage.document.querySelector(`[data-trail-index="${index}"]`);
    const trailName = (index) => trailCard(index).children[1].textContent;
    [
      "Cinder Wake", "Verdant Comet", "Gilded Stardust", "Nebula Veil",
      "Titan Breaker", "Eclipse Veil", "Ion Afterburn", "Prismatic Wake",
      "Voidfire Trail", "Meteor Streak", "Aurora Loop", "Jackpot Spark",
      "Golden Halo", "Solar Arc", "Quantum Tide", "Nova Pulse",
      "Event Horizon", "Eclipse Orbit", "Silver Meteor", "Astral Ribbon",
      "Supernova Spark", "Present Parade", "Frost Shards", "Mistletoe Drift",
    ].forEach((name, index) => assert.equal(trailName(index), name));
    for (const [index, required] of [[1, 8], [2, 18], [3, 30], [6, 44], [7, 58], [9, 78], [10, 96]]) {
      assert.equal(trailCard(index).querySelector("small").textContent, `${required} ENEMIES DEFEATED`);
    }
    assert.equal(trailCard(4).querySelector("small").textContent, "BOSS DEFEATED");
    assert.equal(trailCard(5).querySelector("small").textContent, "SECRET ROUTE");
    assert.equal(trailCard(12).querySelector("small").textContent, "ALL NORMAL ROUTES");
    assert.equal(trailCard(13).querySelector("small").textContent, "PRESTIGE 1");
    assert.equal(trailCard(16).querySelector("small").textContent, "PRESTIGE 2");
    assert.equal(trailCard(19).querySelector("small").textContent, "PRESTIGE 3");
  } finally {
    requirementsPage.dom.window.close();
  }

  const enemyUnlockPage = await createPage({}, {
    "orbit-claims": "200",
    "orbit-enemies-killed": "8",
  });
  try {
    await waitFor(() => enemyUnlockPage.document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(enemyUnlockPage.document, "Customization");
    await waitFor(() => enemyUnlockPage.document.querySelector(".customization-screen"), "Customization did not open");
    assert.equal(enemyUnlockPage.document.querySelector('[data-trail-index="1"] small').textContent, "READY");
    assert.equal(enemyUnlockPage.document.querySelector('[data-trail-index="2"] small').textContent, "18 ENEMIES DEFEATED");
    // The avatar in use says so in words, so themed event cards stay clear.
    assert.equal(enemyUnlockPage.document.querySelector("[data-avatar-index].selected small").textContent, "EQUIPPED");
    enemyUnlockPage.document.querySelectorAll("[data-avatar-index]").forEach((card) => {
      if (!["READY", "EQUIPPED"].includes(card.querySelector("small").textContent)) {
        assert.match(card.querySelector("small").textContent, /ROULETTE/, `${card.children[1].textContent} should show its roulette unlock path`);
      }
    });
  } finally {
    enemyUnlockPage.dom.window.close();
  }

  const { dom, document, window } = await createPage({}, {
    "orbit-secret-unlocked": "1",
    "orbit-unlock-trails": "1",
    "orbit-christmas-unlock-avatar-16": "1",
    "orbit-christmas-unlock-avatar-17": "1",
    "orbit-christmas-unlock-trail-11": "1",
    "orbit-christmas-unlock-trail-21": "1",
    "orbit-christmas-unlock-trail-22": "1",
    "orbit-christmas-unlock-trail-23": "1",
    "orbit-christmas-unlock-skin-26": "1",
    "orbit-christmas-unlock-skin-27": "1",
    "orbit-christmas-unlock-skin-28": "1",
  });
  try {
    const style = document.createElement("style");
    style.textContent = siteStyles;
    document.head.append(style);
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(document, "Customization");
    await waitFor(() => document.querySelector(".customization-screen"), "Customization did not open");
    document.querySelector('[data-avatar-index="17"]').click();
    assert.ok(document.querySelector(".ship-sleigh-art svg path"), "Sleigh should render its runner-and-hull artwork");
    for (const [selector, expected] of [
      ['[data-trail-index="21"]', "trail-present-parade"],
      ['[data-trail-index="22"]', "trail-snowfall-wake"],
      ['[data-trail-index="23"]', "trail-holly-ribbon"],
      ['[data-avatar-index="16"]', "avatar-north-star"],
      ['[data-avatar-index="17"]', "avatar-sleigh"],
    ]) {
      const card = document.querySelector(selector);
      assert.ok(card.classList.contains("limited-cosmetic-card"));
      assert.equal(card.dataset.limitedCosmetic, expected);
    }
    assert.match(siteStyles, /\.cosmetic-card-choice\.limited-cosmetic-card::after\s*\{[^}]*content:\s*"EVENT"/);
    assert.match(siteStyles, /\.ship-color-choice\.limited-cosmetic-card::before\s*\{[^}]*content:\s*"EVENT"/);
    assert.equal(window.getComputedStyle(document.querySelector('[data-trail-index="22"]')).borderTopColor, "rgb(117, 207, 224)");
    assert.equal(window.getComputedStyle(document.querySelector('[data-trail-index="23"]')).borderTopColor, "rgb(110, 169, 108)");
    const limitedSkins = [...document.querySelectorAll('.limited-cosmetic-card[data-limited-cosmetic^="skin-"]')];
    assert.equal(limitedSkins.length, 3);
    limitedSkins.forEach((card) => {
      assert.match(card.getAttribute("aria-label"), /Christmas event/);
    });

    for (const [index, className, count] of [
      ["0", "trail-cinder-wake", 8],
      ["1", "trail-verdant-comet", 8],
      ["2", "trail-gilded-dust", 9],
      ["3", "trail-nebula-veil", 8],
      ["4", "trail-titan-breaker", 8],
      ["5", "trail-eclipse-veil", 8],
      ["6", "trail-ion-afterburn", 8],
      ["7", "trail-prismatic-wake", 8],
      ["8", "trail-voidfire-trail", 8],
      ["9", "trail-meteor-streak", 8],
      ["10", "trail-aurora-loop", 8],
      ["11", "trail-jackpot-spark", 7],
      ["12", "trail-golden-halo", 8],
      ["13", "trail-solar-arc", 8],
      ["14", "trail-quantum-tide", 8],
      ["15", "trail-nova-pulse", 9],
      ["16", "trail-event-horizon", 8],
      ["17", "trail-eclipse-orbit", 8],
      ["18", "trail-silver-meteor", 8],
      ["19", "trail-astral-ribbon", 8],
      ["20", "trail-supernova-spark", 9],
      ["21", "trail-present-parade", 5],
      ["22", "trail-snowfall-wake", 10],
      ["23", "trail-holly-ribbon", 6],
    ]) {
      document.querySelector(`[data-trail-index="${index}"]`).click();
      await waitFor(() => window.localStorage.getItem("orbit-trail") === index, `Trail ${index} was not selected`);
      const particles = document.querySelectorAll(`.trail-preview-scene .${className}`);
      assert.equal(particles.length, count, `${className} should have a distinct, readable particle trail`);
    }
    assert.match(siteStyles, /\.trail-holly-ribbon\s*\{[^}]*width:\s*17px[^}]*height:\s*13px/);
    assert.match(siteStyles, /\.trail-choice-icon\.trail-holly-ribbon\s*\{[^}]*width:\s*30px[^}]*height:\s*26px/);
  } finally {
    dom.window.close();
  }
});

test("Winter Orbit shows live cooldowns and respawns presents when they expire", async () => {
  const now = Date.now();
  const expiry = now + 5000;
  const progress = {
    "orbit-christmas-server-cooldown-24": String(expiry),
    "orbit-asteroids-24": "[0,1]",
    "orbit-level-claims-24": "2",
  };
  let respawns = 0;
  let catchUps = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user: { id: "owner1", username: "Owner_1", role: "owner" } },
    "/api/account/progress": { progress },
    "GET /api/holiday/christmas-advent": {
      day: 3, claimedDays: [], missedDays: [1, 2], catchUpCost: 40, presents: 100, start: "12-01", end: "12-25",
    },
    "POST /api/holiday/christmas-advent/catch-up": () => {
      catchUps++;
      return {
        progress: { ...progress, "orbit-christmas-presents": "60", "orbit-christmas-advent-1": "1", "orbit-christmas-advent-2": "1" },
        days: [1, 2],
        cost: 40,
        rewards: [{ day: 1, reward: "+12 presents" }, { day: 2, reward: "+14 presents" }],
      };
    },
    "POST /api/holiday/christmas-routes/24/respawn": () => {
      respawns++;
      return { progress: { "orbit-level-complete-24": "1" } };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('.tester-sidebar [data-section="rewards"]'), "Control center did not load");
    clickButton(document, "Holiday updates");
    clickButton(document, "Try Winter Orbit");
    await waitFor(() => document.querySelector(".christmas-event-screen"), "Winter Orbit did not open");
    const route = [...document.querySelectorAll(".christmas-level")].find((button) => button.textContent.includes("Frostbound Passage"));
    assert.ok(route);
    assert.equal(route.disabled, true);
    assert.match(route.querySelector("small").textContent, /COOLDOWN 00:0[0-5]/);

    window.Date.now = () => expiry + 1;
    await waitFor(() => respawns === 1, "Expired route presents were not respawned automatically", 2500);
    await waitFor(() => !route.disabled, "Route did not become claimable after presents respawned");
    assert.match(route.querySelector("small").textContent, /Collect 5 presents/);
    assert.equal(window.localStorage.getItem("orbit-asteroids-24"), null);
    assert.equal(window.localStorage.getItem("orbit-level-claims-24"), null);

    clickButton(document, "Advent calendar");
    await waitFor(
      () => [...document.querySelectorAll("button")].some((button) => button.textContent.includes("Recover 2 missed rewards")),
      "Advent catch-up offer did not load",
    );
    const catchUp = [...document.querySelectorAll("button")].find((button) => button.textContent.includes("Recover 2 missed rewards"));
    assert.ok(catchUp, "Calendar should offer a paid catch-up for missed days");
    assert.match(catchUp.textContent, /40 presents/);
    assert.equal(document.querySelector('[data-day="1"]').disabled, true, "Missed days should not be claimable for free");
    assert.match(document.querySelector('[data-day="1"]').textContent, /MISSED/);
    assert.equal(document.querySelector('[data-day="3"]').disabled, false, "Today's reward should remain free");
    catchUp.click();
    await waitFor(() => catchUps === 1, "Missed rewards were not recovered");
    await waitFor(
      () => [...document.querySelectorAll(".menu-copy")].some((copy) => copy.textContent.includes("Recovered 2 rewards for 40 presents")),
      "Catch-up result was not shown",
    );
    assert.equal(document.querySelector('[data-day="1"]').textContent.includes("OPENED"), true);
    assert.equal(document.querySelector('[data-day="2"]').textContent.includes("OPENED"), true);
  } finally {
    dom.window.close();
  }
});

test("Backspace returns to the previous in-app screen", async () => {
  const { dom, document, window, errors } = await createPage();
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(document, "All missions");
    clickButton(document, "Customization");
    window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "Backspace", key: "Backspace" }));
    assert.ok(document.querySelector(".level-menu"), "Backspace should return to mission select");
    window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "Backspace", key: "Backspace" }));
    assert.ok(document.querySelector(".home-screen"), "Backspace should then return to the home screen");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("Prestige is offered after every normal route is complete without a Prestige Gate", async () => {
  const incomplete = await createPage();
  try {
    await waitFor(() => incomplete.document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(incomplete.document, "All missions");
    assert.equal([...incomplete.document.querySelectorAll(".level-button")].some((button) => button.textContent.includes("Prestige now")), false);
    const normalLevels = [...incomplete.document.querySelectorAll(".level-button")];
    assert.equal(normalLevels.length, 20);
    for (const name of ["Nova Crossing", "Meteor Run", "Solar Breaker", "Aurora Run", "Gravity Escape", "Starline Rally", "Titan Passage", "Northstar Reach"]) {
      assert.ok(normalLevels.some((button) => button.textContent.includes(name)), `Missing normal route ${name}`);
    }
    assert.equal(normalLevels.some((button) => button.textContent.includes("Frontier")), false);
    incomplete.document.querySelector(".secret-gate").click();
    assert.equal([...incomplete.document.querySelectorAll(".level-button")].some((button) => button.textContent.includes("Prestige Gate")), false);
  } finally {
    incomplete.dom.window.close();
  }

  const complete = await createPage();
  try {
    await waitFor(() => complete.document.querySelector(".home-screen"), "Home screen did not load");
    const normalRouteIndices = [
      ...Array.from({ length: 12 }, (_, index) => index),
      18,
      19,
      ...Array.from({ length: 6 }, (_, index) => index + 30),
    ];
    normalRouteIndices.forEach((index) => complete.window.localStorage.setItem(`orbit-level-complete-${index}`, "1"));
    clickButton(complete.document, "All missions");
    assert.ok([...complete.document.querySelectorAll("button")].some((button) => button.textContent.includes("Prestige now")));
    assert.equal([...complete.document.querySelectorAll(".level-button")].some((button) => button.textContent.includes("Prestige Gate")), false);
  } finally {
    complete.dom.window.close();
  }
});

const NORMAL_ROUTE_INDICES = [
  ...Array.from({ length: 12 }, (_, index) => index),
  18,
  19,
  ...Array.from({ length: 6 }, (_, index) => index + 30),
];

test("account progress explains how to prestige and how far the player is", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  const progress = Object.fromEntries(NORMAL_ROUTE_INDICES.slice(0, 5).map((index) => [`orbit-level-complete-${index}`, "1"]));
  const { dom, document, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Pilot_7");
    const guide = document.querySelector('[data-control-section="overview"] .prestige-guide');
    assert.ok(guide, "The progress overview should include a prestige guide");
    const text = guide.textContent;
    assert.match(text, /How to prestige/);
    assert.match(text, /Clear every normal route.*5\/20/);
    assert.match(text, /Prestige now/);
    assert.match(text, /kept/i, "The guide should say what survives a prestige");
    assert.match(text, /prestige planet/i, "The guide should say what prestige 1 unlocks");
    assert.match(text, /15 normal routes left/);
    assert.equal([...guide.querySelectorAll("button")].some((button) => button.textContent === "Prestige now"), false);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("a player who clears every normal route can prestige and the server accepts the save", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let stored = {
    ...Object.fromEntries(NORMAL_ROUTE_INDICES.map((index) => [`orbit-level-complete-${index}`, "1"])),
    "orbit-level-3": "1",
    "orbit-best-3": "41000",
    "orbit-asteroids-3": "[0,1]",
    "orbit-claims": "120",
    "orbit-special-claims": "6",
    "orbit-level-complete-12": "1",
    "orbit-key-eclipse": "1",
  };
  const rejections = [];
  const { dom, document, window, errors } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": () => ({ progress: stored }),
    "PUT /api/account/progress": ({ init }) => {
      const { progress } = JSON.parse(init.body);
      const problem = getSuspiciousPlayerMutation(stored, progress, "player");
      if (problem) { rejections.push(problem); return { status: 403, json: { error: problem } }; }
      stored = progress;
      return { progress };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Pilot_7");
    const readyGuide = document.querySelector(".prestige-guide");
    assert.match(readyGuide.textContent, /20\/20/);
    assert.match(readyGuide.textContent, /Ready/);
    const guideButton = [...readyGuide.querySelectorAll("button")].find((button) => button.textContent === "Prestige now");
    assert.ok(guideButton, "A ready player should be able to start prestige from the guide");
    guideButton.click();
    clickButton(document, "Confirm prestige");
    await waitFor(() => window.localStorage.getItem("orbit-prestige") === "1", "Prestige did not complete", 3000);
    assert.deepEqual(rejections, [], "The server anti-cheat check should accept the prestige reset");
    assert.equal(stored["orbit-prestige"], "1", "Prestige 1 should be saved to the account");
    assert.equal(stored["orbit-claims"], "0");
    assert.equal(stored["orbit-special-claims"], "0");
    assert.equal(stored["orbit-level-complete-3"], undefined, "Normal routes reset");
    assert.equal(stored["orbit-level-complete-12"], "1", "Non-normal route progress is kept");
    assert.equal(stored["orbit-key-eclipse"], "1", "Secret keys are kept");
    await waitFor(() => [...document.querySelectorAll("button")].some((button) => button.textContent.trim() === "All missions"), "Main menu did not return after prestige");
    clickButton(document, "All missions");
    const planet = [...document.querySelectorAll("button")].find((button) => button.textContent.startsWith("Fly to prestige planet"));
    assert.ok(planet && !planet.disabled, "Prestige 1 should open the prestige planet");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("the home screen shows who is online to every visitor", async () => {
  const { dom, document, errors } = await createPage({
    "/api/presence": { users: [{ id: "a1", username: "AcePilot", role: "player" }, { id: "b2", username: "Nova", role: "moderator" }], truncated: false },
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    const area = document.querySelector(".home-screen .home-online");
    assert.ok(area, "Signed-out visitors should see the players-online area");
    await waitFor(() => /2 players online/.test(area.textContent), "Online count did not load");
    const names = [...area.querySelectorAll(".home-online-player > span")].map((item) => item.textContent);
    assert.deepEqual(names, ["AcePilot", "Nova"]);
    assert.equal(area.querySelector(".home-online-role.moderator")?.textContent, "Mod", "Staff roles are labelled");
    assert.equal(area.querySelectorAll(".home-online-player .chat-online-dot.online").length, 2, "Each online player gets a green dot");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }

  const empty = await createPage();
  try {
    await waitFor(() => empty.document.querySelector(".home-screen .home-online"), "Online area missing");
    await waitFor(() => /No one is online/.test(empty.document.querySelector(".home-online").textContent), "Empty state did not show");
  } finally {
    empty.dom.window.close();
  }
});

test("DMs show a green dot for online friends and a grey dot for offline friends", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  const friends = [
    { userId: "f1", username: "AcePilot", role: "player", title: "", isOnline: true, unread: 0 },
    { userId: "f2", username: "Bolt", role: "player", title: "", isOnline: false, unread: 0 },
  ];
  const conversation = (userId, username, isOnline) => ({ id: `p-${userId}`, userId, username, role: "player", isOnline, lastMessagePreview: "hey", lastMessageAt: null, unread: 0 });
  const { dom, document, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/friends": { friends, incoming: [], outgoing: [] },
    "/api/chat/global": { messages: [] },
    "/api/chat/conversations": { conversations: [conversation("f1", "AcePilot", true), conversation("f2", "Bolt", false), conversation("s3", "Stranger", true)] },
    "/api/chat/conversations/f1/messages": { messages: [] },
  });
  try {
    await waitFor(() => document.querySelector(".chat-launch-button:not([hidden])"), "Chat launcher did not appear");
    document.querySelector(".chat-launch-button").click();
    await waitFor(() => document.querySelector(".chat-composer textarea"), "Chat did not open");
    document.querySelector('.chat-tab[data-tab="chats"]').click();
    const row = (name) => [...document.querySelectorAll(".chat-panel-content .chat-list-row")].find((item) => item.querySelector(".chat-player-name")?.textContent.startsWith(name));
    await waitFor(() => row("AcePilot") && row("Bolt"), "DM list did not load");
    const aceDot = row("AcePilot").querySelector(".chat-online-dot");
    const boltDot = row("Bolt").querySelector(".chat-online-dot");
    assert.ok(aceDot?.classList.contains("online"), "Online friend shows a green dot");
    assert.equal(aceDot.getAttribute("aria-label"), "Online");
    assert.ok(boltDot && !boltDot.classList.contains("online"), "Offline friend shows a grey dot");
    assert.equal(boltDot.getAttribute("aria-label"), "Offline");
    assert.equal(row("Stranger").querySelector(".chat-online-dot"), null, "Only friends show online status in DMs");
    row("AcePilot").querySelector(".chat-player-name").click();
    await waitFor(() => document.querySelector(".chat-panel-content h3 .chat-online-dot.online"), "Open conversation should show the friend's online dot");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("the Account friends list shows who is online, lists them first and updates live", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let boltOnline = false;
  const friends = () => [
    { userId: "f2", username: "Bolt", role: "player", title: "", isOnline: boltOnline, unread: 0 },
    { userId: "f1", username: "AcePilot", role: "player", title: "", isOnline: true, unread: 0 },
  ];
  const { dom, document, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/friends": () => ({ friends: friends(), incoming: [], outgoing: [] }),
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Pilot_7");
    clickButton(document, "Friends");
    const rows = () => [...document.querySelectorAll(".friends-list:not(.friends-results) .friends-row")];
    await waitFor(() => rows().length === 2, "Friends did not load");
    const describe = () => rows().map((row) => `${row.querySelector(".friends-info b").textContent}:${row.querySelector(".friends-presence-label")?.textContent}`);
    assert.deepEqual(describe(), ["AcePilot:Online", "Bolt:Offline"], "Online friends are listed first with a visible status");
    assert.ok(rows()[0].querySelector(".friends-presence-label .chat-online-dot.online"), "Online friends get a green dot");
    assert.ok(!rows()[1].querySelector(".friends-presence-label .chat-online-dot").classList.contains("online"), "Offline friends get a grey dot");
    assert.match(document.querySelector(".friends-panel, [data-control-section=\"friends\"]").textContent, /2 friends · 1 online/);
    boltOnline = true;
    await waitFor(() => describe().includes("Bolt:Online"), "Status did not update while the list was open", 13000);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("global chat remains usable when the friends snapshot is unavailable", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false, leaderboardOptIn: true, allowFriendRequests: true };
  const globalMessages = [];
  const { dom, document, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/friends": { status: 503, json: { error: "Friends unavailable" } },
    "/api/chat/global": () => ({ messages: globalMessages }),
    "POST /api/chat/global": ({ init }) => {
      const text = JSON.parse(init.body).text;
      const message = { id: `message-${globalMessages.length + 1}`, conversationId: "global", senderId: "pilot", sender: user.username, role: user.role, text, createdAt: new Date().toISOString() };
      globalMessages.push(message);
      return { message };
    },
  });
  try {
    await waitFor(() => document.querySelector(".chat-launch-button:not([hidden])"), "Chat launcher did not appear");
    document.querySelector(".chat-launch-button").click();
    await waitFor(() => document.querySelector('.chat-composer textarea'), "Global chat composer did not appear");
    const input = document.querySelector('.chat-composer textarea');
    input.value = "hello global";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    input.form.requestSubmit();
    await waitFor(() => [...document.querySelectorAll(".chat-message p")].some((item) => item.textContent === "hello global"), "Global chat message did not render");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("usernames in lists, chat and the leaderboard show the title the player has on", async () => {
  const style = { color: "#7df9ff", animation: "none" };
  const user = { username: "Pilot_7", role: "player", appearOffline: false, leaderboardOptIn: true, allowFriendRequests: true };
  const entry = { id: "entry", userId: "a1", username: "AcePilot", title: "Void Walker", titleStyle: style, level: "Vega Outpost", timeMs: 12000, abilities: [] };
  const { dom, document, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/presence": { users: [{ id: "a1", username: "AcePilot", role: "player", title: "Void Walker", titleStyle: style }, { id: "b2", username: "Nova", role: "player" }], truncated: false },
    "/api/leaderboard": { entries: [entry] },
    "/api/friends": { friends: [{ userId: "a1", username: "AcePilot", role: "player", title: "Void Walker", titleStyle: style, isOnline: true, unread: 0 }], incoming: [], outgoing: [] },
    "/api/chat/global": { messages: [{ id: "m1", conversationId: "global", senderId: "a1", sender: "AcePilot", role: "player", title: "Void Walker", titleStyle: style, text: "hi all", createdAt: new Date().toISOString() }] },
  });
  try {
    await waitFor(() => /2 players online/.test(document.querySelector(".home-online")?.textContent ?? ""), "Online list did not load");
    const homeBadges = [...document.querySelectorAll(".home-online .pilot-title-badge")];
    assert.deepEqual(homeBadges.map((badge) => badge.textContent), ["Void Walker"], "Only players with a title get a badge");
    assert.equal(homeBadges[0].style.getPropertyValue("--title-color"), "#7df9ff", "The badge uses the player's title colour");

    document.querySelector(".chat-launch-button").click();
    await waitFor(() => document.querySelector(".chat-message .pilot-title-badge"), "Chat author title did not render");
    assert.equal(document.querySelector(".chat-message .pilot-title-badge").textContent, "Void Walker");
    document.querySelector(".chat-launch-button").click();

    clickButton(document, "All missions");
    clickButton(document, "Online leaderboard");
    await waitFor(() => document.querySelector(".leaderboard-player-button .pilot-title-badge"), "Leaderboard title did not render");
    assert.equal(document.querySelector(".leaderboard-player-button .pilot-title-badge").textContent, "Void Walker");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("malformed local saves do not stop the game from opening", async () => {
  const { dom, document, errors } = await createPage({}, {
    "orbit-custom-levels": "{}",
    "orbit-global-level-cache": "null",
    "orbit-claims": "not a number",
    "orbit-skin": "not a number",
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not open after startup");
    assert.match(document.querySelector(".home-stats").textContent, /0 normal/);
    clickButton(document, "Customization");
    assert.ok(document.querySelector(".ship-preview"));
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("slow startup does not replace an account form a player is filling in", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { dom, document, window } = await createPage({
    "/api/settings": async () => { await gate; return { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [] }; },
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not open after session restore");
    clickButton(document, "Account");
    document.querySelector('input[name="username"]').value = "Pilot_7";
    release();
    await delay(100);
    assert.equal(document.querySelector('input[name="username"]')?.value, "Pilot_7");
  } finally {
    release();
    dom.window.close();
  }
});

test("a partial settings outage does not hide a working account session", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/settings": { status: 503, json: { error: "Settings unavailable" } },
    "/api/account/progress": { progress: { "orbit-claims": "24" } },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Signed-in account was not restored");
    assert.equal(window.localStorage.getItem("orbit-claims"), "24");
  } finally {
    dom.window.close();
  }
});

test("the verified owner can open the local-only control center while the API is unavailable", async () => {
  let apiAvailable = true;
  const owner = { username: "vslxped", role: "owner", offlineOwnerEligible: true, appearOffline: false };
  const { dom, document, window, errors } = await createPage({
    "/api/auth/session": () => apiAvailable
      ? { user: owner }
      : { status: 503, json: { error: "The online service is temporarily unavailable." } },
    "/api/account/progress": { progress: {} },
  });
  try {
    await waitFor(() => window.localStorage.getItem("jacer-offline-owner-grant"), "Verified owner grant was not stored");
    apiAvailable = false;
    const offlineButton = document.querySelector('[aria-label="Open offline owner access"]');
    assert.ok(offlineButton, "Offline owner button is missing from the home screen");
    offlineButton.click();
    const phrase = document.querySelector('input[name="offline-owner-phrase"]');
    assert.ok(phrase, "Offline owner phrase field did not open");
    phrase.value = "T3ster!";
    phrase.form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => document.querySelector(".tester-screen"), "Offline owner panel did not open");
    assert.match(document.querySelector(".tester-console-header").textContent, /local-only/i);
    assert.match(document.querySelector(".tester-scope-badge").textContent, /offline/i);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("offline owner access requires a previously verified owner device", async () => {
  const { dom, document, window, errors } = await createPage({
    "/api/auth/session": { status: 503, json: { error: "The online service is temporarily unavailable." } },
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    document.querySelector('[aria-label="Open offline owner access"]').click();
    const phrase = document.querySelector('input[name="offline-owner-phrase"]');
    phrase.value = "T3ster!";
    phrase.form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => document.querySelector(".offline-owner-panel small[role=status]")?.textContent.includes("has not been verified"), "Missing-device warning did not appear");
    assert.equal(document.querySelector(".tester-screen"), null);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("first sync uses server progress if another device initialized the account first", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let initialization;
  const { dom, document, window } = await createPage({
    "POST /api/auth/login": { user },
    "GET /api/account/progress": { progress: null },
    "PUT /api/account/progress": ({ init }) => {
      initialization = JSON.parse(init.body);
      return { progress: { "orbit-claims": "90", "orbit-skin": "2" } };
    },
  });
  try {
    await delay(30);
    window.localStorage.setItem("orbit-claims", "3");
    clickButton(document, "Account");
    document.querySelector('input[name="username"]').value = "Pilot_7";
    document.querySelector('input[name="password"]').value = "a-valid-password";
    document.querySelector(".account-form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => document.querySelector(".account-dashboard"), "Account did not load");
    assert.equal(initialization.initializeOnly, true);
    assert.equal(window.localStorage.getItem("orbit-claims"), "90");
    assert.equal(window.localStorage.getItem("orbit-skin"), "2");
  } finally {
    dom.window.close();
  }
});

test("startup waits for account progress and blocks gameplay until a failed load is retried", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let progressLoads = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": async () => {
      progressLoads++;
      if (progressLoads === 1) return { status: 503, json: { error: "Progress temporarily unavailable" } };
      return { progress: { "orbit-claims": "42" } };
    },
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not appear after account load failure");
    assert.ok(document.querySelector(".account-sync-warning"), "Account load failure should be visible");
    clickButton(document, "All missions");
    const firstRoute = document.querySelector(".level-button:not([disabled])");
    assert.ok(firstRoute, "First route should be listed");
    firstRoute.click();
    assert.equal(document.querySelector(".game-frame"), null, "Gameplay should stay paused until saved progress loads");
    assert.match(document.querySelector(".account-sync-warning").textContent, /gameplay is paused/i);
    clickButton(document, "Retry account sync");
    await waitFor(() => !document.querySelector(".account-sync-warning"), "Progress retry did not complete");
    assert.equal(window.localStorage.getItem("orbit-claims"), "42");
    document.querySelector(".level-button:not([disabled])").click();
    assert.ok(document.querySelector(".game-frame"), "Gameplay should start after saved progress loads");
  } finally {
    dom.window.close();
  }
});

test("startup keeps the game behind the loading screen until cloud progress is ready", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let releaseProgress;
  const progressGate = new Promise((resolve) => { releaseProgress = resolve; });
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": async () => {
      await progressGate;
      return { progress: { "orbit-claims": "42" } };
    },
  });
  try {
    await waitFor(() => document.querySelector(".startup-screen"), "Startup screen did not appear");
    await delay(50);
    assert.ok(document.querySelector(".startup-screen"), "Startup screen should remain until progress is restored");
    assert.equal(document.querySelector(".home-screen"), null);
    releaseProgress();
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not appear after progress loaded");
    assert.equal(window.localStorage.getItem("orbit-claims"), "42");
  } finally {
    releaseProgress();
    dom.window.close();
  }
});

test("startup reconciles concurrent account changes and preserves a recovery backup", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  const baseline = { "orbit-claims": "5", "orbit-last-level": "Vega Outpost", "orbit-ship-color": "#000000" };
  const remote = { "orbit-claims": "8", "orbit-last-level": "Vega Outpost", "orbit-ship-color": "#abcdef" };
  let getRequests = 0;
  let putRequests = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": () => {
      getRequests++;
      return { progress: remote };
    },
    "PUT /api/account/progress": ({ init }) => {
      putRequests++;
      const body = JSON.parse(init.body);
      if (putRequests === 1) return { status: 409, json: { error: "Progress changed on another device." } };
      assert.deepEqual(body.baseProgress, remote);
      assert.equal(body.progress["orbit-claims"], "8", "Cloud value should win a same-field conflict");
      assert.equal(body.progress["orbit-last-level"], "Emberline Run", "Local-only change should be merged");
      assert.equal(body.progress["orbit-ship-color"], "#abcdef", "Remote-only change should be preserved");
      return { progress: body.progress };
    },
  }, {
    "orbit-claims": "10",
    "orbit-last-level": "Emberline Run",
    "orbit-ship-color": "#000000",
    "jacer-local-owner": "pilot_7",
    "jacer-progress-snapshot-pilot_7": JSON.stringify(baseline),
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home did not load after progress reconciliation");
    await waitFor(() => document.querySelector(".account-sync-warning"), "Concurrent progress warning was not shown");
    assert.equal(getRequests, 2);
    assert.equal(putRequests, 2);
    assert.equal(window.localStorage.getItem("orbit-claims"), "8");
    assert.equal(window.localStorage.getItem("orbit-last-level"), "Emberline Run");
    assert.equal(window.localStorage.getItem("orbit-ship-color"), "#abcdef");
    const backup = JSON.parse(window.localStorage.getItem("jacer-progress-conflict-backup-pilot_7"));
    assert.equal(backup.local["orbit-claims"], "10");
    assert.equal(backup.cloud["orbit-claims"], "8");
    assert.ok(document.querySelector(".account-sync-warning button").textContent.includes("Download recovery backup"));
  } finally {
    dom.window.close();
  }
});

test("legacy local workshop routes do not block account route-progress saves", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let savedProgress;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": { progress: {} },
    "PUT /api/account/progress": ({ init }) => {
      const body = JSON.parse(init.body);
      savedProgress = body.progress;
      return { progress: body.progress };
    },
  }, {
    "jacer-local-owner": "pilot_7",
    "orbit-level-complete-4": "1",
    "orbit-custom-levels": JSON.stringify([{ name: "Local Draft" }]),
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    await waitFor(() => savedProgress, "Account progress was not synced");
    assert.equal(savedProgress["orbit-level-complete-4"], "1");
    assert.equal(savedProgress["orbit-custom-levels"], undefined, "Device-only route drafts must not enter the account save");
    assert.notEqual(window.localStorage.getItem("orbit-custom-levels"), null, "Device-only route drafts should be preserved locally");
  } finally {
    dom.window.close();
  }
});

test("leaderboard profiles show the player's presence and character", async () => {
  const entry = { id: "entry", userId: "player1", username: "Pilot_7", level: "Vega Outpost", timeMs: 12000, abilities: [] };
  const player = { username: "Pilot_7", role: "player", isOnline: true, shipColor: "#abcdef", avatar: 0, skin: 0, trail: 0, asteroids: 42, specialAsteroids: 2, prestige: 0, routesCleared: 1, title: "Cadet" };
  const { dom, document, errors } = await createPage({ "/api/leaderboard": { entries: [entry] }, "/api/players/player1": { player } });
  try {
    await delay(30);
    clickButton(document, "All missions");
    clickButton(document, "Online leaderboard");
    await waitFor(() => document.querySelector(".leaderboard-player-button"), "Leaderboard did not load");
    clickButton(document, "Pilot_7");
    await waitFor(() => document.querySelector(".profile-character-card"), "Player profile did not load");
    assert.equal(document.querySelector(".profile-presence").textContent, "ONLINE NOW");
    assert.match(document.querySelector(".profile-character-card small").textContent, /#abcdef/i);
    clickButton(document, "Back to leaderboard");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("owner leaderboard wipe requires typed confirmation and reports successful deletion", async () => {
  let wipeRequests = 0;
  const owner = { id: "owner1", username: "Owner", role: "owner" };
  const { dom, document, errors } = await createPage({
    "/api/auth/session": { user: owner },
    "POST /api/leaderboard/wipe": async () => {
      wipeRequests++;
      return { deletedEntries: 3, clearedPersonalBestAccounts: 2 };
    },
  });
  try {
    await delay(30);
    clickButton(document, "All missions");
    clickButton(document, "Online leaderboard");
    await waitFor(() => [...document.querySelectorAll("button")].some((button) => button.textContent === "Wipe leaderboard scores and personal best times"), "Owner wipe control did not load");
    clickButton(document, "Wipe leaderboard scores and personal best times");
    const confirmation = document.querySelector(".action-dialog");
    assert.match(confirmation.textContent, /every online leaderboard entry and personal best time/i);
    const input = confirmation.querySelector("input");
    input.value = "NO";
    clickButton(document, "Wipe leaderboard");
    assert.equal(wipeRequests, 0);
    assert.match(confirmation.querySelector('[role="status"]').textContent, /type WIPE exactly/i);
    input.value = "WIPE";
    clickButton(document, "Wipe leaderboard");
    await waitFor(() => document.querySelector(".action-dialog")?.textContent.includes("Leaderboard wipe complete"), "Success dialog did not appear");
    assert.equal(wipeRequests, 1);
    assert.match(document.querySelector(".action-dialog").textContent, /Deleted 3 online scores.*cleared personal best times for 2 accounts/i);
    clickButton(document, "Done");
    await delay(30);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("signed-in player profiles animate their character before friend data finishes loading", async () => {
  let releaseFriends;
  const friendsGate = new Promise((resolve) => { releaseFriends = resolve; });
  const user = { username: "Viewer", role: "player", appearOffline: false, leaderboardOptIn: true, allowFriendRequests: true };
  const entry = { id: "entry", userId: "player1", username: "Pilot_7", level: "Vega Outpost", timeMs: 12000, abilities: [] };
  const player = { id: "player1", username: "Pilot_7", role: "player", isOnline: true, shipColor: "#abcdef", avatar: 0, skin: 0, trail: 0, asteroids: 42, specialAsteroids: 2, prestige: 0, routesCleared: 1 };
  const { dom, document, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/leaderboard": { entries: [entry] },
    "/api/players/player1": { player },
    "/api/friends": async () => { await friendsGate; return { friends: [], incoming: [], outgoing: [] }; },
  });
  try {
    await delay(30);
    clickButton(document, "All missions");
    clickButton(document, "Online leaderboard");
    await waitFor(() => document.querySelector(".leaderboard-player-button"), "Leaderboard did not load");
    clickButton(document, "Pilot_7");
    await waitFor(() => document.querySelector(".profile-character-card .trail-preview-ship")?.style.transform, "Profile character did not begin animating");
    assert.ok(document.querySelector(".profile-friend-action .text-button"), "Friend action should render without waiting for friend data");
    assert.deepEqual(errors, []);
  } finally {
    releaseFriends();
    dom.window.close();
  }
});

test("leaderboard keeps the latest level selection when responses arrive out of order", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const entry = (username, level) => ({ id: username, userId: username, username, level, timeMs: 12000, abilities: [] });
  const { dom, document, window } = await createPage({
    "/api/leaderboard": async ({ url }) => {
      const level = new URL(url, "https://test.example").searchParams.get("level");
      if (level === "Vega Outpost") { await gate; return { entries: [entry("SlowReply", level)] }; }
      if (level === "Emberline Run") return { entries: [entry("LatestReply", level)] };
      return { entries: [] };
    },
  });
  try {
    await delay(30);
    clickButton(document, "All missions");
    clickButton(document, "Online leaderboard");
    const picker = document.querySelector(".leaderboard-level-picker");
    picker.value = "Vega Outpost";
    picker.dispatchEvent(new window.Event("change"));
    picker.value = "Emberline Run";
    picker.dispatchEvent(new window.Event("change"));
    await waitFor(() => document.querySelector(".leaderboard-player-button")?.textContent === "LatestReply", "Latest leaderboard did not load");
    release();
    await delay(60);
    assert.equal(document.querySelector(".leaderboard-player-button").textContent, "LatestReply");
  } finally {
    release();
    dom.window.close();
  }
});

test("account visibility setting saves the requested offline status", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let choice;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "PUT /api/account/presence": ({ init }) => { choice = JSON.parse(init.body).appearOffline; return { appearOffline: choice }; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Pilot_7");
    const privacy = document.querySelector('[aria-label="Appear offline"]');
    privacy.click();
    await waitFor(() => !privacy.disabled, "Visibility did not finish saving");
    assert.equal(choice, true);
    assert.equal(privacy.checked, true);
    const privacyStatus = privacy.closest(".account-presence-setting").nextElementSibling;
    assert.ok(privacyStatus?.classList.contains("presence-setting-status"), "privacy status follows the Appear offline row");
    assert.match(privacyStatus.textContent, /appear offline/i);
  } finally {
    dom.window.close();
  }
});

test("account settings are organized into persistent player tabs", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Pilot_7");
    const overview = document.querySelector('[data-control-section="overview"]');
    const profile = document.querySelector('[data-control-section="profile"]');
    assert.equal(overview.hidden, false);
    assert.equal(profile.hidden, true);
    clickButton(document, "Profile");
    assert.equal(overview.hidden, true);
    assert.equal(profile.hidden, false);
    assert.equal(window.localStorage.getItem("orbit-account-tab"), "profile");
    clickButton(document, "Security");
    assert.equal(document.querySelector('[data-control-section="security"]').hidden, false);
  } finally {
    dom.window.close();
  }
});

test("redeeming a code refreshes the server balance instead of overwriting it with a stale balance", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  const requests = [];
  let progressReads = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": () => {
      progressReads++;
      if (progressReads === 1) return { progress: { "orbit-claims": "100" } };
      requests.push("refresh");
      return { progress: { "orbit-claims": "160" } };
    },
    "PUT /api/account/progress": ({ init }) => {
      requests.push("save");
      return { progress: JSON.parse(init.body).progress };
    },
    "POST /api/codes/redeem": () => {
      requests.push("redeem");
      return { reward: { type: "claims", amount: 10 } };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Flight settings");
    const form = document.querySelector(".settings-code-section form");
    form.querySelector("input").value = "REWARD";
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => form.querySelector('[role="status"]').textContent.startsWith("Success:"), "Reward did not finish refreshing");
    assert.deepEqual(requests, ["save", "redeem", "refresh"]);
    assert.equal(window.localStorage.getItem("orbit-claims"), "160");
  } finally {
    dom.window.close();
  }
});

test("currency collected while a code is being redeemed is retained with the reward", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let release;
  let redemptionStarted = false;
  let progressReads = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": () => ({ progress: { "orbit-claims": ++progressReads === 1 ? "100" : "160" } }),
    "PUT /api/account/progress": ({ init }) => ({ progress: JSON.parse(init.body).progress }),
    "POST /api/codes/redeem": async () => {
      redemptionStarted = true;
      await gate;
      return { reward: { type: "claims", amount: 10 } };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Flight settings");
    const form = document.querySelector(".settings-code-section form");
    form.querySelector("input").value = "REWARD";
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => redemptionStarted, "Redemption did not start");
    window.localStorage.setItem("orbit-claims", "105");
    release();
    await waitFor(() => form.querySelector('[role="status"]').textContent.startsWith("Success:"), "Reward did not finish refreshing");
    assert.equal(window.localStorage.getItem("orbit-claims"), "165");
  } finally {
    release();
    dom.window.close();
  }
});

test("an uncertain code redemption pauses cloud saving until the account is reloaded", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let progressWrites = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": { progress: { "orbit-claims": "100" } },
    "PUT /api/account/progress": ({ init }) => {
      progressWrites++;
      return { progress: JSON.parse(init.body).progress };
    },
    "POST /api/codes/redeem": () => { throw new Error("Connection lost"); },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Flight settings");
    const form = document.querySelector(".settings-code-section form");
    form.querySelector("input").value = "REWARD";
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => form.querySelector('[role="status"]').textContent.includes("Could not confirm"), "Uncertain redemption was not reported");
    window.localStorage.setItem("orbit-claims", "105");
    await delay(2600);
    assert.equal(progressWrites, 1);
  } finally {
    dom.window.close();
  }
});

test("a concurrent currency conflict keeps local progress and warns that cloud saving paused", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let progressWrites = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": { progress: { "orbit-claims": "100" } },
    "PUT /api/account/progress": () => {
      progressWrites++;
      return { status: 409, json: { error: "Progress changed on another device. Your local progress is still on this device; reload to reconcile the latest cloud progress before saving again." } };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Flight settings");
    window.localStorage.setItem("orbit-claims", "105");
    const form = document.querySelector(".settings-code-section form");
    form.querySelector("input").value = "REWARD";
    form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => document.querySelector(".account-sync-warning"), "Conflict warning was not shown");
    assert.match(document.querySelector(".account-sync-warning").textContent, /your local progress is still on this device/i);
    await delay(2600);
    assert.equal(progressWrites, 1);
    assert.equal(window.localStorage.getItem("orbit-claims"), "105");
  } finally {
    dom.window.close();
  }
});

test("background save failures are visible and the warning clears after a successful retry", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let progressWrites = 0;
  let releaseRetry;
  const retryGate = new Promise((resolve) => { releaseRetry = resolve; });
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "GET /api/account/progress": { progress: { "orbit-claims": "100" } },
    "PUT /api/account/progress": async ({ init }) => {
      progressWrites++;
      if (progressWrites === 1) return { status: 503, json: { error: "Progress service unavailable" } };
      if (progressWrites === 2) await retryGate;
      return { progress: JSON.parse(init.body).progress };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    window.localStorage.setItem("orbit-claims", "105");
    await waitFor(() => document.querySelector(".account-sync-warning"), "Failed background save was not shown", 3000);
    assert.match(document.querySelector(".account-sync-warning").textContent, /saved on this device but have not been confirmed online/i);
    assert.equal(window.localStorage.getItem("orbit-claims"), "105");
    releaseRetry();
    await waitFor(() => progressWrites >= 2 && !document.querySelector(".account-sync-warning"), "Save retry did not clear the warning", 4000);
    assert.equal(window.localStorage.getItem("orbit-claims"), "105");
  } finally {
    releaseRetry();
    dom.window.close();
  }
});

test("registration shows the one-time recovery code and does not save before progress loads", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let progressWrites = 0;
  const { dom, document, window } = await createPage({
    "GET /api/auth/human-challenge": { token: "test-challenge", question: "What is 2 + 2?" },
    "POST /api/auth/register": { user, recoveryCode: "ABCD-2345-EFGH-6789" },
    "GET /api/account/progress": { status: 503, json: { error: "Progress temporarily unavailable" } },
    "PUT /api/account/progress": () => { progressWrites++; return { progress: {} }; },
  }, { "orbit-claims": "88", "orbit-special-claims": "12", "orbit-skin": "4" });
  try {
    await delay(30);
    clickButton(document, "Account");
    clickButton(document, "Create a new account");
    await waitFor(() => !document.querySelector('input[name="human-answer"]').disabled, "Human check did not load");
    document.querySelector('input[name="username"]').value = "Pilot_7";
    document.querySelector('input[name="human-answer"]').value = "4";
    document.querySelector('input[name="password"]').value = "a-valid-password";
    document.querySelector(".account-form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => document.querySelector(".recovery-code-display"), "One-time recovery code was not shown");
    assert.equal(document.querySelector(".recovery-code-display").textContent, "ABCD-2345-EFGH-6789");
    assert.equal(window.localStorage.getItem("orbit-claims"), null);
    assert.equal(window.localStorage.getItem("orbit-special-claims"), null);
    assert.equal(window.localStorage.getItem("orbit-skin"), null);
    await delay(2600);
    assert.equal(progressWrites, 0);
  } finally {
    dom.window.close();
  }
});

test("owner indicator remains stable after page updates", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  const { dom, document } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} } });
  try {
    await waitFor(() => document.querySelector(".owner-account-indicator"), "Owner indicator was not displayed");
    const indicator = document.querySelector(".owner-account-indicator");
    await delay(50);
    assert.equal(document.querySelector(".owner-account-indicator"), indicator);
  } finally {
    dom.window.close();
  }
});

test("owner star opens paused in-game quick tools and applies personal test resources", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  const { dom, document, window } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} } });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "All missions");
    document.querySelector(".level-button:not([disabled])").click();
    await waitFor(() => document.querySelector(".game-frame"), "Mission did not start");
    await waitFor(() => document.querySelector(".owner-account-indicator"), "Owner quick button was not restored in-game");
    window.confirm = () => true;
    document.querySelector(".owner-account-indicator").click();
    await waitFor(() => document.querySelector(".role-quick-overlay"), "Owner quick panel did not open");
    assert.equal(document.querySelector(".owner-quick-overlay"), document.querySelector(".role-quick-overlay"));
    const inputs = document.querySelectorAll(".role-quick-form input");
    inputs[0].value = "123";
    inputs[1].value = "45";
    clickButton(document, "Apply resources");
    assert.equal(window.localStorage.getItem("orbit-claims"), "123");
    assert.equal(window.localStorage.getItem("orbit-special-claims"), "45");
    clickButton(document, "Return to level");
    assert.equal(document.querySelector(".role-quick-overlay"), null);
    assert.ok(document.querySelector(".game-frame"));
  } finally {
    dom.window.close();
  }
});

test("tester bubble opens an isolated quick panel with tester styling", async () => {
  const user = { username: "Tester_1", role: "tester", appearOffline: false };
  const { dom, document } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} } });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Tester_1"]'), "Tester session was not restored");
    clickButton(document, "All missions");
    document.querySelector(".level-button:not([disabled])").click();
    await waitFor(() => document.querySelector(".game-frame"), "Mission did not start");
    await waitFor(() => document.querySelector(".tester-role"), "Tester quick button was not restored in-game");
    document.querySelector(".tester-role").click();
    await waitFor(() => document.querySelector(".tester-quick-overlay"), "Tester quick panel did not open");
    assert.match(document.querySelector(".role-quick-panel h2").textContent, /Tester/);
    clickButton(document, "Return to level");
  } finally {
    dom.window.close();
  }
});

test("control center keeps sections separate and preserves drafts while switching worlds and management tools", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let savedConfig;
  let savedRoulette;
  let rouletteWrites = 0;
  let codeLoads = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "PUT /api/game-config": ({ init }) => { savedConfig = JSON.parse(init.body).config; return { config: savedConfig }; },
    "PUT /api/settings/roulette-tiers": ({ init }) => { rouletteWrites++; savedRoulette = JSON.parse(init.body).tiers; return { rouletteTiers: savedRoulette }; },
    "/api/admin/codes": () => {
      codeLoads++;
      return { codes: [{ id: "code-1", maxUses: null, perPlayerLimit: 1, uses: 2, reward: { type: "claims", amount: 25 }, enabled: true, expiresAt: null }] };
    },
    "/api/admin/users": { users: [] },
    "/api/admin/messages": { messages: [] },
  });
  try {
    window.confirm = () => true;
    const style = document.createElement("style");
    style.textContent = siteStyles;
    document.head.append(style);
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('.tester-sidebar [data-section="rewards"]'), "Control center did not load");
    const rewards = document.querySelector('[data-control-section="rewards"]');
    const profile = document.querySelector('[data-control-section="profile"]');
    assert.equal(window.getComputedStyle(rewards).display, "grid");
    assert.equal(window.getComputedStyle(profile).display, "none");
    assert.equal(document.querySelector('[data-section="rewards"]').getAttribute("aria-current"), "page");
    assert.ok(rewards.querySelector('[data-rainbow-star-chance]'));
    assert.equal(rewards.querySelector(".roulette-settings-editor"), null);

    clickButton(document, "Resources");
    assert.equal(window.getComputedStyle(rewards).display, "none");
    assert.equal(window.getComputedStyle(document.querySelector(".tester-world-tabs")).display, "none");
    const claims = profile.querySelector('input[type="number"]');
    claims.value = "17";
    clickButton(document, "Levels & prestige");
    const sanctuaryInputs = [...document.querySelectorAll('.tester-levels label')]
      .filter((label) => label.querySelector("span")?.textContent === "Celestial Sanctum")
      .map((label) => label.querySelector("input"));
    assert.equal(sanctuaryInputs.length, 2);
    sanctuaryInputs[0].click();
    assert.equal(sanctuaryInputs[1].checked, sanctuaryInputs[0].checked);
    clickButton(document, "Unlock normal levels");
    assert.equal(claims.value, "17");
    clickButton(document, "World chances & rewards");
    const star = rewards.querySelector('[data-rainbow-star-chance]');
    star.value = "11";
    star.dispatchEvent(new window.Event("input", { bubbles: true }));
    clickButton(document, "Prestige world");
    star.value = "27";
    star.dispatchEvent(new window.Event("input", { bubbles: true }));
    clickButton(document, "Normal world");
    assert.equal(star.value, "11");
    assert.equal(claims.value, "17");
    clickButton(document, "Save settings");
    // The full test suite runs other server/browser fixtures concurrently on
    // slower Windows machines. This is an async UI save, not a short polling
    // assertion, so give it enough time without weakening the condition.
    await waitFor(() => window.localStorage.getItem("orbit-claims") === "17", "Settings did not finish saving", 6000);
    assert.equal(savedConfig.normal.rainbowStarChance, 11);
    assert.equal(savedConfig.prestige.rainbowStarChance, 27);
    assert.equal(window.localStorage.getItem("orbit-claims"), "17");

    clickButton(document, "Roulette & spinning");
    const tier = document.querySelector('.roulette-tier-card[data-buy-in="5"]');
    const asteroidChance = tier.querySelector('[data-roulette-field="chance.claims"]');
    const colorChance = tier.querySelector('[data-roulette-field="chance.color"]');
    asteroidChance.value = "44";
    clickButton(document, "Save roulette tiers");
    assert.match(document.querySelector('.roulette-settings-editor [role="status"]').textContent, /totaling 100%/);
    assert.equal(rouletteWrites, 0);
    asteroidChance.value = "41";
    colorChance.value = "21";
    clickButton(document, "Save roulette tiers");
    await waitFor(() => savedRoulette, "Roulette tiers did not save");
    assert.equal(savedRoulette[0].chances.claims, 41);
    assert.equal(savedRoulette[0].chances.color, 21);

    clickButton(document, "Reward codes");
    await waitFor(() => document.querySelector('.tester-player-management:not([hidden]) input[type="text"]'), "Code tools did not load");
    await waitFor(() => [...document.querySelectorAll("button")].some((button) => button.textContent.trim() === "Edit"), "Code list did not load");
    const codeInput = document.querySelector('.tester-player-management:not([hidden]) input[type="text"]');
    codeInput.value = "DRAFT-CODE";
    clickButton(document, "Edit");
    assert.ok(document.querySelector(".redemption-code-edit"));
    assert.equal(document.querySelector('.redemption-code-edit [aria-label="Unlimited total uses"]').checked, true);
    clickButton(document, "Cancel");
    clickButton(document, "Messages");
    await waitFor(() => document.querySelector('[aria-label="Message title"]'), "Message tools did not load");
    clickButton(document, "Reward codes");
    assert.equal(document.querySelector('.tester-player-management:not([hidden]) input[type="text"]').value, "DRAFT-CODE");
    assert.equal(codeLoads, 1);
    clickButton(document, "Update log");
    await waitFor(() => document.querySelector(".update-log-editor"), "Update editor did not load");
    clickButton(document, "Add update");
    document.querySelector('[data-update-title="0"]').value = "Draft title";
    clickButton(document, "Add update");
    assert.equal(document.querySelector('[data-update-title="1"]').value, "Draft title");
    clickButton(document, "Remove");
    clickButton(document, "Remove update");
    await delay(0);
    assert.equal(document.querySelector('[data-update-title="0"]').value, "Draft title");
  } finally {
    dom.window.close();
  }
});

test("update log preserves pasted formatting, supports indentation, and publishes safe plain text", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let saved;
  let writes = 0;
  const { dom, document, window, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "PUT /api/settings/update-log": ({ init }) => {
      writes++;
      saved = validateUpdateLog(JSON.parse(init.body).entries);
      assert.ok(saved, "Server rejected the editor's update log");
      return { updateLog: saved };
    },
  });
  try {
    window.confirm = () => true;
    const style = document.createElement("style");
    style.textContent = siteStyles;
    document.head.append(style);
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    clickButton(document, "Update log");
    await waitFor(() => document.querySelector(".update-log-editor"), "Update editor did not load");
    clickButton(document, "Add update");
    document.querySelector('[data-update-title="0"]').value = "Big update";
    let body = document.querySelector('[data-update-body="0"]');
    body.value = "alpha\nbeta\ngamma";
    body.setSelectionRange(0, 11);
    clickButton(document, "Indent");
    assert.equal(body.value, "    alpha\n    beta\ngamma");
    clickButton(document, "Outdent");
    assert.equal(body.value, "alpha\nbeta\ngamma");

    const useTab = document.querySelector(".update-log-tab-option input");
    assert.equal(useTab.checked, false, "Tab should normally move focus");
    useTab.click();
    body.setSelectionRange(5, 5);
    const tab = new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    body.dispatchEvent(tab);
    assert.equal(tab.defaultPrevented, true);
    assert.equal(body.value, "alpha    \nbeta\ngamma");
    body.value = "\talpha\n  beta\ngamma";
    body.setSelectionRange(0, "\talpha\n  beta\n".length);
    const shiftTab = new window.KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    body.dispatchEvent(shiftTab);
    assert.equal(shiftTab.defaultPrevented, true);
    assert.equal(body.value, "alpha\nbeta\ngamma");
    body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(useTab.checked, false);
    const navigationTab = new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    body.dispatchEvent(navigationTab);
    assert.equal(navigationTab.defaultPrevented, false);

    body.value = "x".repeat(20_001);
    body.dispatchEvent(new window.Event("input", { bubbles: true }));
    document.querySelector(".update-log-editor").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    assert.equal(body.value.length, 20_001, "Long pastes should not be silently truncated");
    assert.equal(writes, 0);
    assert.match(document.querySelector('.update-log-editor [role="status"]').textContent, /20,000/);

    body.value = "🚀".repeat(10_000);
    for (let index = 0; index < 5; index++) {
      clickButton(document, "Add update");
      document.querySelector('[data-update-title="0"]').value = `Extra update ${index}`;
      document.querySelector('[data-update-body="0"]').value = "🚀".repeat(10_000);
    }
    document.querySelector(".update-log-editor").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    assert.equal(writes, 0);
    assert.match(document.querySelector('.update-log-editor [role="status"]').textContent, /200 KB/);
    for (let index = 0; index < 5; index++) {
      clickButton(document, "Remove");
      clickButton(document, "Remove update");
      await delay(0);
    }
    body = document.querySelector('[data-update-body="0"]');

    const pasted = `    First paragraph\n\n\t- Second paragraph\n      ${"x".repeat(900)}\n\n<img src=x onerror=alert(1)>  \n`;
    body.value = pasted;
    body.dispatchEvent(new window.Event("input", { bubbles: true }));
    document.querySelector(".update-log-editor").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => document.querySelector('.update-log-editor [role="status"]')?.textContent.includes("published"), "Update did not publish");
    assert.equal(saved[0].body, pasted);
    body = document.querySelector('[data-update-body="0"]');
    assert.equal(body.value, pasted);
    clickButton(document, "Back to game");
    clickButton(document, "Updates");
    const rendered = document.querySelector(".credits-updates article p");
    assert.equal(rendered.textContent, pasted);
    assert.equal(rendered.querySelector("img"), null);
    assert.equal(window.getComputedStyle(rendered).whiteSpace, "pre-wrap");
    assert.equal(window.getComputedStyle(rendered).overflowWrap, "anywhere");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("tester control center omits owner-only management sections", async () => {
  const user = { username: "Tester_1", role: "tester", appearOffline: false };
  const { dom, document } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} } });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Tester_1"]'), "Tester session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector(".tester-sidebar"), "Control center did not load");
    assert.equal(document.querySelector('[data-section="players"]'), null);
    assert.equal(document.querySelector('[data-section="codes"]'), null);
    assert.match(document.querySelector(".tester-scope-badge").textContent, /LOCAL TEST MODE/);
  } finally {
    dom.window.close();
  }
});

test("saving from another section opens the world that has invalid reward odds", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let writes = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "PUT /api/game-config": () => { writes++; return { config: DEFAULT_GAME_CONFIG }; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('[data-section="rewards"]'), "Control center did not load");
    clickButton(document, "Prestige world");
    const odds = document.querySelector('[data-roll-odds="Common"]');
    odds.value = String(Number(odds.value) + 1);
    odds.dispatchEvent(new window.Event("input", { bubbles: true }));
    clickButton(document, "Resources");
    clickButton(document, "Save settings");
    assert.equal(document.querySelector('[data-section="rewards"]').getAttribute("aria-current"), "page");
    assert.equal(document.querySelector(".tester-world-tabs .selected").textContent, "Prestige world");
    assert.match(document.querySelector(".tester-save-status").textContent, /prestige world rarity chances total/i);
    assert.equal(writes, 0);
  } finally {
    dom.window.close();
  }
});

test("workshop switches between normal and flipped areas without silently dropping unsupported tiles", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  const { dom, document } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} } });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('[data-section="workshop"]'), "Owner tools did not load");
    clickButton(document, "Level workshop");
    clickButton(document, "Open level maker");
    const prestige = [...document.querySelectorAll("label")].find((label) => label.textContent.includes("Prestige route")).querySelector("input");
    prestige.click();
    clickButton(document, "Gravity");
    document.querySelector('[aria-label="Normal tile 1"]').click();
    const flipped = [...document.querySelectorAll("button")].find((button) => button.textContent === "Flipped planet area");
    assert.equal(flipped.hidden, false);
    flipped.click();
    assert.equal(document.querySelector('[aria-label="Flipped planet area grid"]').hidden, false);
    assert.equal(document.querySelector('button[data-tile="block"]').disabled, true);
    assert.equal(document.querySelector('button[data-tile="exitKey"]').disabled, false);
    clickButton(document, "Normal area");
    assert.equal(document.querySelector('[aria-label="Normal area grid"]').hidden, false);
    assert.equal(document.querySelector('button[data-tile="exitKey"]').disabled, true);
    clickButton(document, "Delete");
    clickButton(document, "Platform");
    assert.equal(document.querySelector(".maker-mode-label").textContent, "BUILD MODE");
    prestige.click();
    assert.equal(flipped.hidden, true);
  } finally {
    dom.window.close();
  }
});

test("owners can edit built-in routes without shrinking their original route", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let savedLevel;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "PUT /api/settings/builtin-level-overrides": ({ init }) => {
      savedLevel = JSON.parse(init.body).level;
      return { level: savedLevel, builtinLevelOverrides: { "0": savedLevel } };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('[data-section="workshop"]'), "Owner tools did not load");
    clickButton(document, "Level workshop");
    clickButton(document, "Open level maker");
    clickButton(document, "Edit Vega Outpost");
    assert.equal(document.querySelector('[aria-label="Level name"]').value, "Vega Outpost");
    assert.equal(document.querySelectorAll('[aria-label^="Normal tile"]').length, 144);
    document.querySelector('[aria-label="Level name"]').value = "Vega Outpost Revised";
    clickButton(document, "Save built-in changes");
    await waitFor(() => document.querySelector(".level-menu"), "Built-in route did not return to the level menu");
    assert.equal(savedLevel.name, "Vega Outpost Revised");
    assert.equal(savedLevel.length, 13);
  } finally {
    dom.window.close();
  }
});

test("owner control center shows each sidebar group heading once", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  const { dom, document } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} }, "/api/admin/users": { users: [] } });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('.tester-sidebar [data-section="rewards"]'), "Control center did not load");
    const headings = [...document.querySelectorAll(".tester-sidebar-heading")].map((heading) => heading.textContent);
    assert.equal(new Set(headings).size, headings.length, `Duplicate sidebar headings: ${headings.join(", ")}`);
    const ownerGroup = [...document.querySelectorAll(".tester-sidebar-heading")].find((heading) => heading.textContent === "Owner management");
    assert.ok(ownerGroup.parentElement.querySelector('[data-section="chat-filter"]'));
    assert.ok(ownerGroup.parentElement.querySelector('[data-section="players"]'));
  } finally {
    dom.window.close();
  }
});

test("control center refresh reloads server sections with fresh data", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let codeLoads = 0;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/admin/users": { users: [] },
    "/api/admin/codes": () => {
      codeLoads++;
      return { codes: codeLoads === 1 ? [] : [{ id: "fresh-code", maxUses: null, perPlayerLimit: 1, uses: 0, reward: { type: "claims", amount: 5 }, enabled: true, expiresAt: null }] };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('.tester-sidebar [data-section="codes"]'), "Control center did not load");
    clickButton(document, "Reward codes");
    await waitFor(() => document.body.textContent.includes("No codes yet."), "Reward codes did not load");
    clickButton(document, "Reward codes");
    await delay(50);
    assert.equal(codeLoads, 1, "Switching back to a section should not refetch by itself");
    clickButton(document, "Refresh");
    await waitFor(() => codeLoads === 2, "Refresh did not reload the reward codes");
    await waitFor(() => !document.body.textContent.includes("No codes yet.") && document.body.textContent.includes("enabled"), "Fresh reward code was not shown");
    assert.match(document.querySelector(".tester-refreshed-at").textContent, /Updated/);
  } finally {
    dom.window.close();
  }
});

test("control center refresh warns before discarding unsaved settings and reloads shared config", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let configLoads = 0;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/admin/users": { users: [] },
    "GET /api/game-config": () => { configLoads++; return { config: DEFAULT_GAME_CONFIG }; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('[data-rainbow-star-chance]'), "Control center did not load");
    const loadsBefore = configLoads;
    const input = document.querySelector("[data-rainbow-star-chance]");
    const original = input.value;
    input.value = "77";
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    clickButton(document, "Refresh");
    await waitFor(() => document.querySelector(".action-dialog"), "Unsaved-changes warning was not shown");
    document.querySelector(".action-dialog-cancel").click();
    assert.equal(document.querySelector("[data-rainbow-star-chance]").value, "77", "Cancel should keep the draft");
    clickButton(document, "Refresh");
    await waitFor(() => document.querySelector(".action-dialog-confirm"), "Warning did not reopen");
    document.querySelector(".action-dialog-confirm").click();
    await waitFor(() => configLoads > loadsBefore, "Shared game config was not reloaded");
    await waitFor(() => document.querySelector("[data-rainbow-star-chance]")?.value === original, "Draft value was not replaced by the saved value");
    assert.equal(document.querySelector('[data-section="rewards"]').getAttribute("aria-current"), "page");
  } finally {
    dom.window.close();
  }
});

test("quick tools show live level stats and can reload their values", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  const { dom, document } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} } });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "All missions");
    document.querySelector(".level-button:not([disabled])").click();
    await waitFor(() => document.querySelector(".game-frame"), "Mission did not start");
    await waitFor(() => document.querySelector(".owner-account-indicator"), "Owner quick button was not restored in-game");
    document.querySelector(".owner-account-indicator").click();
    await waitFor(() => document.querySelector(".role-quick-overlay"), "Owner quick panel did not open");
    const stats = document.querySelector(".role-quick-stats");
    assert.ok(stats, "Quick panel should show live level stats");
    assert.match(stats.textContent, /Asteroids\s*0 \/ \d+/);
    assert.match(stats.textContent, /Time/);
    assert.match(stats.textContent, /Enemies/);
    const claims = document.querySelector(".role-quick-form input");
    claims.value = "999";
    clickButton(document, "Refresh values");
    assert.equal(document.querySelector(".role-quick-form input").value, "0");
    clickButton(document, "Collect all current asteroids");
    await waitFor(() => document.querySelector(".action-dialog-confirm"), "Collect confirmation did not open");
    document.querySelector(".action-dialog-confirm").click();
    await waitFor(() => /Asteroids\s*(\d+) \/ \1/.test(document.querySelector(".role-quick-stats").textContent), "Stats did not update after collecting");
    clickButton(document, "Return to level");
  } finally {
    dom.window.close();
  }
});

test("player accounts rely on the Control Center Refresh button instead of their own link", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let userLoads = 0;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/admin/users": () => { userLoads++; return { users: [] }; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('.tester-sidebar [data-section="players"]'), "Control center did not load");
    clickButton(document, "Player accounts");
    await waitFor(() => userLoads === 1, "Player accounts did not load");
    assert.equal([...document.querySelectorAll("button")].some((button) => button.textContent.trim() === "Refresh accounts"), false);
    clickButton(document, "Refresh");
    await waitFor(() => userLoads === 2, "Header Refresh did not reload player accounts");
  } finally {
    dom.window.close();
  }
});

test("players can delete their own account from Security after confirming", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  const deleteRequests = [];
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "POST /api/account/delete": ({ init }) => { deleteRequests.push(JSON.parse(init.body)); return {}; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    clickButton(document, "Pilot_7");
    clickButton(document, "Security");
    const section = document.querySelector(".account-delete-section");
    assert.ok(section, "Security should offer a delete-account option to players");
    const [password, confirmName] = section.querySelectorAll("input");
    const submit = [...section.querySelectorAll("button")].find((button) => button.textContent === "Delete my account");
    assert.ok(submit);

    password.value = "test-password-123";
    confirmName.value = "pilot_7";
    submit.click();
    await delay(30);
    assert.match(section.querySelector("[role=status]").textContent, /doesn't match/i);
    assert.equal(document.querySelector(".action-dialog"), null);
    assert.equal(deleteRequests.length, 0);

    confirmName.value = "Pilot_7";
    submit.click();
    await waitFor(() => document.querySelector(".action-dialog"), "Final confirmation was not shown");
    document.querySelector(".action-dialog-cancel").click();
    await delay(30);
    assert.equal(deleteRequests.length, 0, "Cancel must not delete");

    submit.click();
    await waitFor(() => document.querySelector(".action-dialog-confirm"), "Final confirmation did not reopen");
    document.querySelector(".action-dialog-confirm").click();
    await waitFor(() => deleteRequests.length === 1, "Delete request was not sent");
    assert.deepEqual(deleteRequests[0], { currentPassword: "test-password-123", confirmUsername: "Pilot_7" });
    await waitFor(() => !document.querySelector('[aria-label="Account: Pilot_7"]'), "Player was not signed out after deleting");
    assert.match(document.body.textContent, /account was deleted/i);
    assert.equal(window.localStorage.getItem("orbit-account-tab"), "security");
  } finally {
    dom.window.close();
  }
});

test("staff accounts do not get the self-delete option", async () => {
  for (const role of ["owner", "tester"]) {
    const user = { username: "Staff_1", role, appearOffline: false };
    const { dom, document } = await createPage({ "/api/auth/session": { user }, "/api/account/progress": { progress: {} } });
    try {
      await waitFor(() => document.querySelector('[aria-label="Account: Staff_1"]'), "Account did not load");
      clickButton(document, "Staff_1");
      clickButton(document, "Security");
      assert.equal(document.querySelector(".account-delete-section"), null, `${role} should not see self-delete`);
    } finally {
      dom.window.close();
    }
  }
});

const communityLevelEntry = (overrides = {}) => ({
  id: "c0ffee0000000000000000aa",
  authorName: "Builder_Pilot",
  level: { name: "Comet Alley", briefing: "Hop the comet walls.", length: 30, asteroids: [], walls: [5, 10, 15], enemies: [8], spikes: [12], gravity: [], theme: "nebula" },
  status: "approved",
  plays: 3,
  likes: 1,
  likedByMe: false,
  reviewNote: "",
  updatedAt: "2026-12-11T00:00:00.000Z",
  ...overrides,
});

test("players browse approved community levels and play them without account rewards", async () => {
  const requests = [];
  const { dom, document } = await createPage({
    "/api/community-levels": ({ init }) => { requests.push(`${init.method ?? "GET"} community-levels`); return { levels: [communityLevelEntry()] }; },
    "POST /api/community-levels/c0ffee0000000000000000aa/play": () => { requests.push("play"); return { ok: true }; },
    "POST /api/rewards/asteroid": () => { requests.push("reward"); return { status: 500, json: { error: "should not be called" } }; },
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(document, "Community levels");
    await waitFor(() => document.querySelector(".community-level-card"), "Community levels did not load");
    const card = document.querySelector(".community-level-card");
    assert.match(card.textContent, /Comet Alley/);
    assert.match(card.textContent, /by Builder_Pilot/);
    assert.match(card.textContent, /3 plays/);
    assert.equal(document.querySelectorAll(".community-route-preview i").length, 30);
    assert.equal([...document.querySelectorAll("button")].find((button) => button.textContent === "Log in to build levels").disabled, true, "Guests cannot build");
    document.querySelector('[aria-label="Play Comet Alley"]').click();
    await waitFor(() => document.querySelector("#game-world"), "Community level did not start");
    assert.equal(document.body.dataset.levelTheme, "nebula");
    await waitFor(() => requests.includes("play"), "Play was not counted");
    assert.equal(requests.includes("reward"), false);
  } finally {
    dom.window.close();
  }
});

test("players build a community level with templates and save it as a draft", async () => {
  const user = { username: "Builder_Pilot", role: "player", appearOffline: false, humanVerified: true };
  let saved;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/community-levels/mine": { levels: [], limit: 15 },
    "POST /api/community-levels": ({ init }) => {
      saved = JSON.parse(init.body).level;
      return { status: 201, json: { level: communityLevelEntry({ status: "draft", level: saved }) } };
    },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Builder_Pilot"]'), "Session was not restored");
    clickButton(document, "Community levels");
    clickButton(document, "My levels");
    await waitFor(() => document.body.textContent.includes("You have not built a level yet."), "My levels did not load");
    clickButton(document, "Build a new level");
    await waitFor(() => document.querySelector(".community-maker"), "Community maker did not open");
    for (const tile of ["asteroid", "special", "portal"]) assert.equal(document.querySelector(`button[data-tile="${tile}"]`), null, `${tile} must not be offered to players`);
    const submit = [...document.querySelectorAll("button")].find((button) => button.textContent === "Submit for review");
    assert.equal(submit.disabled, true, "Submitting needs a name, obstacles, and a cleared playtest");
    clickButton(document, "Warm-up run");
    assert.match(document.querySelector(".maker-stats").textContent, /\d+ platforms/);
    const name = document.querySelector('[aria-label="Level name"]');
    name.value = "Comet Alley";
    name.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    assert.match(document.querySelector(".maker-checklist").textContent, /✓ Give it a name/);
    assert.match(document.querySelector(".maker-checklist").textContent, /○ Clear it yourself in a playtest/);
    assert.equal(submit.disabled, true);
    const theme = document.querySelector('[aria-label="Level theme"]');
    theme.value = "frost";
    theme.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    clickButton(document, "Save to account");
    await waitFor(() => saved, "Draft was not saved");
    assert.equal(saved.name, "Comet Alley");
    assert.equal(saved.theme, "frost");
    assert.deepEqual(saved.asteroids, []);
    assert.ok(saved.walls.length >= 3, JSON.stringify(saved));
    await waitFor(() => document.body.textContent.includes("Saved to your account."), "Save confirmation was not shown");
  } finally {
    dom.window.close();
  }
});

test("level makers approve community levels from the Level reviews queue", async () => {
  const user = { username: "Route_Maker", role: "level-maker", appearOffline: false };
  let review;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/admin/community-levels": { levels: [communityLevelEntry({ status: "pending", plays: 0, likes: 0 })] },
    "POST /api/admin/community-levels/c0ffee0000000000000000aa/review": ({ init }) => { review = JSON.parse(init.body); return { json: { ok: true, status: "approved" } }; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Route_Maker"]'), "Session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('[data-section="level-reviews"]'), "Level reviews section is missing");
    clickButton(document, "Level reviews");
    await waitFor(() => document.querySelector('[aria-label="Approve Comet Alley"]'), `Pending level did not load: ${document.querySelector(".community-review-panel")?.outerHTML.slice(0, 400)}`);
    document.querySelector('[aria-label="Approve Comet Alley"]').click();
    await waitFor(() => document.querySelector(".action-dialog-confirm"), "Approve dialog did not open");
    document.querySelector(".action-dialog-confirm").click();
    await waitFor(() => review, "Review was not sent");
    assert.equal(review.decision, "approve");
    await waitFor(() => document.body.textContent.includes("No levels are waiting for review."), `Queue did not empty: ${document.querySelector(".community-review-panel").textContent.slice(0, 300)}`);
  } finally {
    dom.window.close();
  }
});

test("sign-up shows the human check as a picture with a New picture button and reloads it after a failed attempt", async () => {
  let challengeLoads = 0;
  let registerAttempts = 0;
  const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";
  const { dom, document, window } = await createPage({
    "GET /api/auth/human-challenge": () => {
      challengeLoads++;
      return { token: `token-${challengeLoads}`, mode: "captcha", question: "Type the 6 characters in the picture.", image: pixel };
    },
    "POST /api/auth/register": ({ init }) => {
      registerAttempts++;
      assert.equal(JSON.parse(init.body).humanChallenge.token, `token-${challengeLoads}`);
      return { status: 409, json: { error: "That username is already taken." } };
    },
  });
  try {
    await delay(30);
    clickButton(document, "Account");
    clickButton(document, "Create a new account");
    await waitFor(() => !document.querySelector('input[name="human-answer"]').disabled, "Human check did not load");
    const image = document.querySelector(".human-check-image");
    assert.ok(image && !image.hidden, "The check should be shown as a picture");
    assert.equal(image.getAttribute("src"), pixel);
    assert.match(document.querySelector(".human-check-status").textContent, /in the picture/);
    assert.equal(challengeLoads, 1);

    clickButton(document, "New picture");
    await waitFor(() => challengeLoads === 2 && !document.querySelector('input[name="human-answer"]').disabled, "New picture did not load");

    document.querySelector('input[name="username"]').value = "Pilot_7";
    document.querySelector('input[name="human-answer"]').value = "ABCDEF";
    document.querySelector('input[name="password"]').value = "a-valid-password";
    document.querySelector(".account-form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await waitFor(() => registerAttempts === 1, "Sign-up was not attempted");
    await waitFor(() => challengeLoads === 3, "A fresh picture was not loaded after the failed sign-up");
    assert.equal(document.querySelector('input[name="human-answer"]').value, "", "Old answer should be cleared for the new picture");
  } finally {
    dom.window.close();
  }
});

const storeCatalog = { enabled: true, testMode: true, products: [
  { id: "asteroid-crate", name: "Asteroid Crate", description: "350 asteroids", priceCents: 299, currency: "usd" },
  { id: "supporter-pack", name: "Supporter Pack", description: "Once per account.", priceCents: 499, currency: "usd", oncePerAccount: true, owned: true },
] };

test("the shop lists store packs and opens Stripe Checkout for the chosen pack", async () => {
  const user = { username: "Buyer_Pilot", role: "player", appearOffline: false };
  let checkoutBody;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "PUT /api/account/progress": ({ init }) => ({ progress: JSON.parse(init.body).progress ?? {} }),
    "/api/store/products": storeCatalog,
    "POST /api/store/checkout": ({ init }) => { checkoutBody = JSON.parse(init.body); return { url: "https://checkout.stripe.com/c/pay/cs_test_123" }; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Buyer_Pilot"]'), "Session was not restored");
    clickButton(document, "Power-up shop");
    await waitFor(() => document.querySelector('[aria-label="Buy Asteroid Crate for $2.99"]'), "Store packs did not load");
    assert.match(document.querySelector(".store-status").textContent, /TEST MODE/);
    const supporter = document.querySelector('[aria-label="Buy Supporter Pack for $4.99"]');
    assert.equal(supporter.disabled, true, "An owned Supporter Pack cannot be bought again");
    document.querySelector('[aria-label="Buy Asteroid Crate for $2.99"]').click();
    await waitFor(() => checkoutBody, "Checkout was not requested");
    assert.deepEqual(checkoutBody, { productId: "asteroid-crate" }, "Only the product id is sent, never a price");
  } finally {
    dom.window.close();
  }
});

test("returning from Stripe confirms the purchase and adds the items to the account", async () => {
  const user = { username: "Buyer_Pilot", role: "player", appearOffline: false };
  let confirmBody;
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: { "orbit-claims": "5" } },
    "POST /api/store/confirm": ({ init }) => { confirmBody = JSON.parse(init.body); return { json: { status: "paid", productId: "asteroid-crate", progress: { "orbit-claims": "355", "orbit-supporter": "1" } } }; },
  }, {}, "https://test.example/?store=success&session_id=cs_test_abcdefghij123");
  try {
    await waitFor(() => confirmBody, "Purchase was not confirmed");
    assert.equal(confirmBody.sessionId, "cs_test_abcdefghij123");
    await waitFor(() => document.querySelector(".action-dialog")?.textContent.includes("Thank you!"), `Thank-you message was not shown: ${document.body.innerHTML.slice(0, 600)}`);
    assert.equal(window.location.search, "", "Checkout details are removed from the address bar");
    assert.equal(window.localStorage.getItem("orbit-claims"), "355");
  } finally {
    dom.window.close();
  }
});

test("owners turn on the Stripe webhook backup from the Control Center", async () => {
  const user = { username: "Owner_1", role: "owner", appearOffline: false };
  let configured = false;
  let setupCalls = 0;
  const { dom, document } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/admin/users": { users: [] },
    "/api/admin/store": () => ({ enabled: true, mode: "test", paidPurchases: 2, webhook: configured ? { configured: true, source: "control-center", url: "https://www.jacers.site/api/store/webhook" } : { configured: false } }),
    "POST /api/admin/store/webhook": () => { setupCalls++; configured = true; return { webhook: { configured: true, source: "control-center", url: "https://www.jacers.site/api/store/webhook" } }; },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Owner_1"]'), "Owner session was not restored");
    clickButton(document, "Flight settings");
    clickButton(document, "Open");
    await waitFor(() => document.querySelector('[data-section="store"]'), "Asteroid store section is missing");
    clickButton(document, "Asteroid store");
    await waitFor(() => document.querySelector(".store-admin-summary"), "Store status did not load");
    assert.match(document.querySelector(".store-admin-summary").textContent, /TEST: no real money/);
    assert.match(document.querySelector(".store-admin-summary").textContent, /Webhook backupOff/);
    clickButton(document, "Set up webhook backup");
    await waitFor(() => setupCalls === 1 && document.querySelector(".store-admin-summary")?.textContent.includes("On: https://www.jacers.site/api/store/webhook"), "Webhook status did not update");
    assert.ok([...document.querySelectorAll("button")].some((button) => button.textContent === "Redo webhook setup"));
  } finally {
    dom.window.close();
  }
});

test("Play shows the tutorial once, then goes straight to the next mission", async () => {
  const { dom, document } = await createPage();
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    const play = document.querySelector(".play-next-button");
    assert.ok(play, "Home screen should have a Play button");
    assert.match(play.textContent, /Next: Vega Outpost/);
    play.click();
    const overlay = document.querySelector(".tutorial-overlay");
    assert.ok(overlay, "The first Play should open How to play");
    assert.equal(document.querySelector(".game-frame"), null, "The mission waits for the tutorial");
    for (let step = 0; step < 4; step++) clickButton(document, "Next");
    assert.match(document.querySelector(".tutorial-card h2").textContent, /beacon/i);
    clickButton(document, "Start mission");
    await waitFor(() => document.querySelector(".game-frame"), "Mission did not start after the tutorial");
    assert.equal(document.querySelector(".tutorial-overlay"), null);
    assert.match(document.querySelector(".sector-intro")?.textContent ?? "", /Vega Outpost/);
    assert.equal(document.defaultView.localStorage.getItem("jacer-tutorial-seen"), "1");
  } finally {
    dom.window.close();
  }
});

test("Enter on the home screen starts the first uncleared mission and mission select marks it", async () => {
  const { dom, document, window } = await createPage({}, {
    "jacer-tutorial-seen": "1",
    "orbit-level-complete-0": "1",
    "orbit-level-1": "1",
  });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    assert.match(document.querySelector(".play-next-button").textContent, /Next: Emberline Run/);
    clickButton(document, "All missions");
    await waitFor(() => document.querySelector(".level-button.next-mission"), "Mission select should mark the next mission");
    const next = document.querySelector(".level-button.next-mission");
    assert.match(next.textContent, /Emberline Run/);
    assert.equal(document.activeElement, next, "The next mission should have focus so Enter starts it");
    clickButton(document, "Main menu");
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not return");
    document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await waitFor(() => document.querySelector(".game-frame"), "Enter did not start the mission");
    assert.match(document.querySelector(".sector-intro")?.textContent ?? "", /Emberline Run/);
  } finally {
    dom.window.close();
  }
});

test("landing on top of a wall works like a platform and gives the jumps back", async () => {
  const { dom, document, window, errors } = await createPage();
  try {
    await startFirstMission(document);
    const player = document.querySelector(".player");
    const readX = () => Number(player.style.transform.match(/translate\((-?[\d.]+)px/)?.[1]);
    const readY = () => Number(player.style.transform.match(/translate\(-?[\d.]+px, (-?[\d.]+)px/)?.[1]);
    const key = (type, code, keyName) => window.dispatchEvent(new window.KeyboardEvent(type, { code, key: keyName }));
    const pressJump = () => { key("keydown", "Space", " "); key("keyup", "Space", " "); };
    const floorY = readY();
    // Walk right until the first (short) wall stops the ship.
    key("keydown", "ArrowRight", "ArrowRight");
    const waitUntilStill = async (read, accept, message, timeout) => {
      const started = Date.now();
      let last = read();
      while (Date.now() - started < timeout) {
        await delay(90);
        const value = read();
        if (value === last && accept(value)) return value;
        last = value;
      }
      assert.fail(message);
    };
    await waitUntilStill(readX, (x) => x > 200, "The ship never reached the first wall", 5000);
    key("keyup", "ArrowRight", "ArrowRight");
    const wallX = readX();
    // Spend both jumps, then drift over the wall and drop onto it.
    pressJump();
    await delay(140);
    pressJump();
    await waitFor(() => readY() < floorY - 80, "The double jump did not lift the ship", 1500);
    key("keydown", "ArrowRight", "ArrowRight");
    await waitFor(() => readX() > wallX + 30, "The ship could not move over the wall", 1500);
    key("keyup", "ArrowRight", "ArrowRight");
    const restY = await waitUntilStill(readY, (y) => y < floorY, "The ship did not come to rest on the wall", 3000);
    assert.equal(restY, floorY - 23, "The ship should sit flush on the wall top, not hover or sink");
    // Both jumps were used in the air, so jumping again proves landing restored them.
    pressJump();
    await waitFor(() => readY() < restY - 40, "Jumping off the platform did not work", 900);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("jumping into the top of the level stops the ship instead of throwing it to the end of the route", async () => {
  // Very low gravity lets a double jump reach the invisible ceiling. Touching
  // it used to push the ship "out the side" of that level-wide strip, which put
  // it past the finish.
  const config = { ...DEFAULT_GAME_CONFIG, normal: { ...DEFAULT_GAME_CONFIG.normal, gravityForce: 0.15 } };
  const { dom, document, window, errors } = await createPage({ "/api/game-config": { config } });
  try {
    await startFirstMission(document);
    const player = document.querySelector(".player");
    const readX = () => Number(player.style.transform.match(/translate\((-?[\d.]+)px/)?.[1]);
    const readY = () => Number(player.style.transform.match(/translate\(-?[\d.]+px, (-?[\d.]+)px/)?.[1]);
    const key = (type, code, keyName) => window.dispatchEvent(new window.KeyboardEvent(type, { code, key: keyName }));
    const pressJump = () => { key("keydown", "Space", " "); key("keyup", "Space", " "); };
    const startX = readX();
    pressJump();
    await delay(140);
    pressJump();
    let highest = Infinity;
    let furthest = startX;
    const started = Date.now();
    while (Date.now() - started < 3500) {
      await delay(50);
      highest = Math.min(highest, readY());
      furthest = Math.max(furthest, readX());
    }
    assert.ok(highest < -40, `The test needs the jump to reach the top of the level (highest y ${highest})`);
    assert.ok(furthest - startX < 10, `The ship was thrown sideways from x ${startX} to x ${furthest}`);
    assert.ok(highest > -110, `The ship went through the top of the level (y ${highest})`);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("the portal arena fills the game view and takes every movement key", async () => {
  // A saved portal location right where the ship starts opens the arena at once.
  const location = JSON.stringify({ source: "Vega Outpost", index: 0, y: 300 });
  const { dom, document, window, errors } = await createPage({}, { "orbit-portal-location-eclipse": location });
  try {
    await startFirstMission(document);
    await waitFor(() => document.querySelector(".portal-key-room"), "The portal arena did not open");
    const room = document.querySelector(".portal-key-room");
    assert.equal(room.parentElement, document.querySelector(".game-frame"), "The arena is part of the game view");
    assert.ok(room.querySelector(".portal-room-sky"), "The arena has its own sky");
    assert.equal(room.querySelector(".portal-room-boundary"), null, "The arena is not drawn as a window");
    assert.ok(room.querySelector(".portal-boss-bar"), "The Void Warden has a health bar");
    assert.match(document.querySelector(".boss-warning")?.textContent ?? "", /VOID WARDEN/);
    const ship = room.querySelector(".portal-room-player");
    const readX = () => Number(ship.style.transform.match(/translate\((-?[\d.]+)px/)?.[1]);
    const readY = () => Number(ship.style.transform.match(/translate\(-?[\d.]+px, (-?[\d.]+)px/)?.[1]);
    const key = (type, code) => window.dispatchEvent(new window.KeyboardEvent(type, { code }));
    const hold = async (code, ms = 250) => { key("keydown", code); await delay(ms); key("keyup", code); };
    // Jump and dive first, before the Warden drifts over (the test page has no layout).
    const floorY = readY();
    await hold("KeyW", 20);
    await delay(100);
    assert.ok(readY() < floorY - 10, "W jumped");
    const beforeDive = readY();
    key("keydown", "KeyS"); key("keyup", "KeyS");
    await delay(60);
    assert.ok(readY() > beforeDive, "S dives back down");
    await waitFor(() => readY() >= floorY, "The dive lands on the floor", 800);
    let x = readX();
    await hold("KeyD", 150);
    assert.ok(readX() > x + 10, `D moved the ship right (${x} -> ${readX()})`);
    x = readX();
    await hold("KeyA", 120);
    assert.ok(readX() < x - 10, `A moved the ship left (${x} -> ${readX()})`);
    x = readX();
    await hold("ArrowRight", 150);
    assert.ok(readX() > x + 10, "The right arrow moved the ship");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("landing on the Titan's head damages it and bounces the ship", async () => {
  // Hazards sit well past the Titan: sparse routes are auto-filled, which put a sentry under it.
  const titanRoute = { name: "Vega Outpost", briefing: "Titan test.", length: 14, asteroids: [7], walls: [11, 12], enemies: [9, 10], spikes: [8], gravity: [], boss: true, bossIndex: 3 };
  const { dom, document, window, errors } = await createPage({
    "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [], builtinLevelOverrides: { 0: titanRoute } },
  });
  try {
    await startFirstMission(document);
    const titan = document.querySelector("#game-world .boss");
    assert.ok(titan, "The route has a Titan");
    assert.ok(titan.classList.contains("has-enemy-art"), "The Titan is drawn with its art from the start");
    const hud = document.querySelector(".boss-hud");
    assert.ok(hud?.querySelector(".boss-health-bar"), "The Titan has a health bar");
    const startHealth = hud.textContent;
    const key = (type, code) => window.dispatchEvent(new window.KeyboardEvent(type, { code }));
    const tap = (code) => { key("keydown", code); key("keyup", code); };
    const player = document.querySelector(".player");
    const readX = () => Number(player.style.transform.match(/translate\((-?[\d.]+)px/)?.[1]);
    const readY = () => Number(player.style.transform.match(/translate\(-?[\d.]+px, (-?[\d.]+)px/)?.[1]);
    // Steer deliberately so frame timing can't decide the outcome: run up,
    // climb straight up clear of the head (top at y 205, left edge x 680), drift over it, then drop.
    key("keydown", "ArrowRight");
    await waitFor(() => readX() >= 500, "The ship did not reach the Titan", 3000);
    key("keyup", "ArrowRight");
    tap("Space");
    await delay(140);
    tap("Space");
    await waitFor(() => readY() < 140, "The double jump did not clear the Titan's head", 2000);
    key("keydown", "ArrowRight");
    await waitFor(() => readX() >= 680 || hud.textContent !== startHealth, "The ship did not get over the Titan", 2000);
    key("keyup", "ArrowRight");
    await waitFor(() => hud.textContent !== startHealth, "Landing on the Titan did not damage it", 3000);
    assert.equal(document.querySelector(".game-over-screen"), null, "A stomp does not end the run");
    assert.match(document.body.textContent, /Titan Core stomped|TITAN CORE/);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("a Dark Knight shows its health, warns new pilots and glows before it fires", async () => {
  const knightRoute = { name: "Vega Outpost", briefing: "Knight test.", length: 14, asteroids: [7], walls: [11, 12], enemies: [9, 10], spikes: [8], gravity: [], miniBosses: [3] };
  const { dom, document, window, errors } = await createPage({
    "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [], builtinLevelOverrides: { 0: knightRoute } },
  });
  try {
    await startFirstMission(document);
    const knight = document.querySelector("#game-world .mini-boss.dark-knight");
    assert.ok(knight, "The route has a Dark Knight");
    const marks = knight.querySelectorAll(".knight-health i");
    assert.ok(marks.length >= 2, "Each point of health has a mark");
    assert.equal(knight.querySelectorAll(".knight-health i.lost").length, 0);
    // Moving starts the run, which wakes the knight up.
    window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "ArrowLeft" }));
    await delay(60);
    window.dispatchEvent(new window.KeyboardEvent("keyup", { code: "ArrowLeft" }));
    await waitFor(() => document.querySelector(".boss-warning.knight-warning"), "The Dark Knight was not introduced");
    assert.match(document.querySelector(".knight-warning").textContent, /DARK KNIGHT/);
    let chargedBeforeShot = false;
    await waitFor(() => {
      if (knight.classList.contains("charging")) chargedBeforeShot = true;
      return document.querySelector(".mini-projectile");
    }, "The Dark Knight never fired", 5000);
    assert.ok(chargedBeforeShot, "The knight glowed before its shot");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("prestige sentries are elite: still one hit, but they telegraph and follow up with a second shot", async () => {
  // Built-in route 13 is the first open prestige route, Comet Foundry.
  const eliteRoute = { name: "Comet Foundry", briefing: "Elite test.", length: 14, asteroids: [7], walls: [11, 12], enemies: [3, 10], spikes: [8], gravity: [], prestige: true, prestigeRequirement: 1 };
  const { dom, document, window, errors } = await createPage({
    "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [], builtinLevelOverrides: { 13: eliteRoute } },
  }, { "orbit-prestige": "2" });
  try {
    await waitFor(() => document.querySelector(".home-screen"), "Home screen did not load");
    clickButton(document, "All missions");
    const prestigePlanet = [...document.querySelectorAll("button")].find((button) => button.textContent.startsWith("Fly to prestige planet"));
    assert.ok(prestigePlanet, "The prestige planet is open at prestige 2");
    prestigePlanet.click();
    await waitFor(() => [...document.querySelectorAll(".level-button:not([disabled])")].some((button) => button.textContent.includes("Comet Foundry")), "Comet Foundry did not appear", 3000);
    [...document.querySelectorAll(".level-button:not([disabled])")].find((button) => button.textContent.includes("Comet Foundry")).click();
    await waitFor(() => document.querySelector("#game-world .enemy"), "The prestige route did not start");
    const sentry = document.querySelector("#game-world .enemy");
    assert.ok(sentry?.classList.contains("elite-sentry"), "Prestige sentries use the elite look");
    window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "ArrowLeft" }));
    await delay(60);
    window.dispatchEvent(new window.KeyboardEvent("keyup", { code: "ArrowLeft" }));
    let glowed = false;
    await waitFor(() => {
      if (sentry.classList.contains("charging")) glowed = true;
      return document.querySelectorAll(".projectile.elite-round").length >= 2;
    }, "The elite sentry did not fire its two-shot burst", 6000);
    assert.ok(glowed, "The sentry glowed before firing");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("sentries on normal routes keep their original single shot", async () => {
  const normalRoute = { name: "Vega Outpost", briefing: "Sentry test.", length: 14, asteroids: [7], walls: [11, 12], enemies: [3, 10], spikes: [8], gravity: [] };
  const { dom, document, window, errors } = await createPage({
    "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [], builtinLevelOverrides: { 0: normalRoute } },
  }, { "orbit-prestige": "2" });
  try {
    await startFirstMission(document);
    assert.equal(document.querySelector("#game-world .enemy.elite-sentry"), null);
    window.dispatchEvent(new window.KeyboardEvent("keydown", { code: "ArrowLeft" }));
    await delay(60);
    window.dispatchEvent(new window.KeyboardEvent("keyup", { code: "ArrowLeft" }));
    await waitFor(() => document.querySelector(".projectile"), "A sentry did not fire", 6000);
    assert.equal(document.querySelector(".projectile.elite-round"), null, "Normal sentries do not fire elite rounds");
    await delay(250);
    assert.equal(document.querySelectorAll(".projectile").length, 1, "No follow-up shot on normal routes");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

async function startAimRoute(pointerType) {
  // One sentry on screen at tile 3: its centre is at (704, 309); the ship's centre starts at (144, 329).
  const aimRoute = { name: "Vega Outpost", briefing: "Aim test.", length: 14, asteroids: [7], walls: [11, 12], enemies: [3, 10], spikes: [8], gravity: [] };
  const page = await createPage({
    "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [], builtinLevelOverrides: { 0: aimRoute } },
  }, { "orbit-powerups": JSON.stringify({ cannon: 3 }) });
  await startFirstMission(page.document);
  const { window, document } = page;
  const key = (code) => { window.dispatchEvent(new window.KeyboardEvent("keydown", { code })); window.dispatchEvent(new window.KeyboardEvent("keyup", { code })); };
  key("Digit4");
  const pointAt = (x, y) => {
    const event = new window.MouseEvent("pointermove", { clientX: x, clientY: y, bubbles: true });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    document.querySelector(".game-frame").dispatchEvent(event);
  };
  const fireAndReadAngle = async () => {
    const before = document.querySelectorAll(".player-projectile").length;
    key("KeyE");
    await waitFor(() => document.querySelectorAll(".player-projectile").length > before, "The cannon did not fire");
    const shots = document.querySelectorAll(".player-projectile");
    const shot = shots[shots.length - 1];
    await waitFor(() => /rotate\(/.test(shot.style.transform), "The shot was never drawn");
    return Number(shot.style.transform.match(/rotate\((-?[\d.e-]+)rad\)/)?.[1]);
  };
  return { ...page, pointAt, fireAndReadAngle };
}
const SENTRY_ANGLE = Math.atan2(309 - 329, 704 - 144);

test("on PC the cannon gets a slight aim assist, but only near a target", async () => {
  const { dom, errors, pointAt, fireAndReadAngle } = await startAimRoute("mouse");
  try {
    pointAt(144, 0); // straight up: nothing there, so the shot goes exactly where the mouse is
    const upward = await fireAndReadAngle();
    assert.ok(Math.abs(upward - -Math.PI / 2) < 0.01, `An aim away from every target is untouched (${upward})`);
    await new Promise((resolve) => setTimeout(resolve, 450));
    const mouseAngle = -0.12; // about 5 degrees above the sentry
    pointAt(144 + 560, 329 + 560 * Math.tan(mouseAngle));
    const assisted = await fireAndReadAngle();
    assert.ok(Math.abs(assisted - SENTRY_ANGLE) < Math.abs(mouseAngle - SENTRY_ANGLE) * 0.5, `A near miss is pulled toward the sentry (${assisted})`);
    assert.ok(Math.abs(assisted - SENTRY_ANGLE) > 0.005, "The assist is slight, not a full lock");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("on mobile the cannon aims itself at the nearest enemy", async () => {
  const { dom, errors, pointAt, fireAndReadAngle } = await startAimRoute("touch");
  try {
    pointAt(144, 0); // a touch somewhere else on the screen
    const angle = await fireAndReadAngle();
    assert.ok(Math.abs(angle - SENTRY_ANGLE) < 0.01, `The shot locks onto the sentry (${angle} vs ${SENTRY_ANGLE})`);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("sentries are drawn with their vector art and keep their hitbox size", async () => {
  const { dom, document, errors } = await createPage();
  try {
    await startFirstMission(document);
    const sentries = [...document.querySelectorAll("#game-world .enemy")];
    assert.ok(sentries.length > 0, "The first mission has sentries");
    sentries.forEach((sentry) => {
      assert.ok(sentry.classList.contains("has-enemy-art"));
      const art = sentry.querySelector(":scope > svg.enemy-art.sentry-art");
      assert.ok(art, "Each sentry carries its drawing");
      assert.equal(art.getAttribute("viewBox"), "0 0 48 48", "The drawing matches the 48px sentry hitbox");
      assert.equal(sentry.querySelectorAll(".enemy-art").length, 1, "The drawing is added once");
    });
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("spamming jump against a wall never lets the ship fly higher than a double jump", async () => {
  const { dom, document, window, errors } = await createPage();
  try {
    await startFirstMission(document);
    const player = document.querySelector(".player");
    const readY = () => Number(player.style.transform.match(/translate\(-?[\d.]+px, (-?[\d.]+)px/)?.[1]);
    const key = (type, code, keyName) => window.dispatchEvent(new window.KeyboardEvent(type, { code, key: keyName }));
    const pressJump = () => { key("keydown", "Space", " "); key("keyup", "Space", " "); };
    const floorY = readY();
    // Measure a normal double jump from the floor.
    let peak = floorY;
    pressJump();
    await delay(140);
    pressJump();
    for (let tick = 0; tick < 30; tick++) { await delay(50); peak = Math.min(peak, readY()); }
    await waitFor(() => readY() === floorY, "The ship did not land after the test jump", 3000);
    const doubleJumpHeight = floorY - peak;
    // Now push into the walls while hammering jump for a few seconds.
    let highest = floorY;
    key("keydown", "ArrowRight", "ArrowRight");
    for (let press = 0; press < 30; press++) {
      pressJump();
      for (let tick = 0; tick < 3; tick++) { await delay(40); highest = Math.min(highest, readY()); }
    }
    key("keyup", "ArrowRight", "ArrowRight");
    // Standing on the short wall (23px up) plus jump timing can add a little
    // height, but one extra mid-air jump would add about half a double jump.
    assert.ok(floorY - highest <= doubleJumpHeight + 23 + 60, `Ship climbed ${floorY - highest}px; a double jump is ${doubleJumpHeight}px`);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("the level editor autosaves unfinished drafts on the device and reopens them", async () => {
  const user = { username: "Builder_Pilot", role: "player", appearOffline: false, humanVerified: true };
  const { dom, document, window } = await createPage({
    "/api/auth/session": { user },
    "/api/account/progress": { progress: {} },
    "/api/community-levels/mine": { levels: [], limit: 15 },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Builder_Pilot"]'), "Session was not restored");
    clickButton(document, "Community levels");
    clickButton(document, "My levels");
    await waitFor(() => document.body.textContent.includes("You have not built a level yet."), "My levels did not load");
    clickButton(document, "Build a new level");
    await waitFor(() => document.querySelector(".community-maker"), "Community maker did not open");
    assert.match(document.querySelector(".maker-drafts summary").textContent, /Your drafts \(0\)/);
    // An unfinished level: one spike and a name, nowhere near submittable.
    const name = document.querySelector('[aria-label="Level name"]');
    name.value = "Half Built";
    name.dispatchEvent(new window.Event("input", { bubbles: true }));
    clickButton(document, "Spike");
    document.querySelector('[aria-label="Normal tile 5"]').click();
    await waitFor(() => document.querySelector(".maker-draft-status").textContent.includes("All changes saved"), "The draft did not autosave", 2500);
    const stored = JSON.parse(window.localStorage.getItem("jacer-maker-drafts-community"));
    assert.equal(stored.length, 1);
    assert.equal(stored[0].draft.name, "Half Built");
    assert.equal(stored[0].draft.tiles[4], "spike");
    // Leave and start again: the draft is listed and opens where it was left.
    clickButton(document, "Back to community levels");
    clickButton(document, "Build a new level");
    await waitFor(() => document.querySelector(".community-maker"), "Community maker did not reopen");
    assert.match(document.querySelector(".maker-drafts summary").textContent, /Your drafts \(1\)/);
    assert.equal(document.querySelector('[aria-label="Level name"]').value, "", "A new level starts empty");
    document.querySelector('[aria-label="Open draft Half Built"]').click();
    assert.equal(document.querySelector('[aria-label="Level name"]').value, "Half Built");
    assert.equal(document.querySelector('[aria-label="Normal tile 5"]').dataset.kind, "spike");
    // Saving explicitly keeps one draft rather than making a copy.
    clickButton(document, "Save draft");
    assert.match(document.querySelector(".maker-draft-status").textContent, /Draft saved on this device/);
    assert.equal(JSON.parse(window.localStorage.getItem("jacer-maker-drafts-community")).length, 1);
  } finally {
    dom.window.close();
  }
});

// A short route whose hazards sit past its end (they are filtered out), so
// holding right flies straight to the beacon.
const OPEN_ROUTE = { name: "Vega Outpost", briefing: "Save test.", length: 4, asteroids: [], walls: [20, 21], enemies: [20, 21], spikes: [20], gravity: [] };

async function clearOpenRoute(document, window) {
  await startFirstMission(document);
  const key = (type, code) => window.dispatchEvent(new window.KeyboardEvent(type, { code }));
  const tap = (code) => { key("keydown", code); key("keyup", code); };
  // The route keeps one sentry: arm the cannon and shoot it while flying right.
  tap("Digit4");
  key("keydown", "ArrowRight");
  const fire = window.setInterval(() => tap("KeyE"), 120);
  try {
    await waitFor(() => /Claim/.test(document.querySelector(".win-screen h1")?.textContent ?? ""), "The route was not cleared", 8000);
  } finally {
    window.clearInterval(fire);
    key("keyup", "ArrowRight");
  }
}

test("a route clear that can't reach the server retries, then switches to offline mode and uploads when back online", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let serverReachable = false;
  let failedWrites = 0;
  let savedProgress = null;
  const { dom, document, window, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [], builtinLevelOverrides: { 0: OPEN_ROUTE } },
    "GET /api/account/progress": { progress: { "orbit-claims": "100", "orbit-powerups": JSON.stringify({ cannon: 3 }) } },
    "PUT /api/account/progress": ({ init }) => {
      if (!serverReachable) { failedWrites++; return { status: 503, json: { error: "Progress service unavailable" } }; }
      savedProgress = JSON.parse(init.body).progress;
      return { progress: savedProgress };
    },
    "POST /api/runs/start": { status: 503, json: { error: "Service unavailable" } },
    "POST /api/runs": { status: 503, json: { error: "Service unavailable" } },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    await clearOpenRoute(document, window);
    const status = () => [...document.querySelectorAll(".win-screen .online-service-status")].map((item) => item.textContent).join(" | ");
    await waitFor(() => /Offline mode/.test(status()), "Repeated failures should switch to offline mode", 12000);
    assert.ok(failedWrites >= 3, `Saving was tried ${failedWrites} times before switching to offline mode`);
    assert.match(document.querySelector(".offline-save-banner").textContent, /saving to this device/);
    assert.equal(document.querySelector(".account-sync-warning"), null, "Offline mode replaces the failure warning");
    assert.equal(window.localStorage.getItem("orbit-level-complete-0"), "1", "The route clear is kept on this device");
    const leave = [...document.querySelectorAll(".win-screen button")].find((button) => button.textContent === "Mission select");
    assert.ok(leave && !leave.disabled, "The player is no longer stuck on the win screen");
    assert.ok([...document.querySelectorAll(".win-screen button")].find((button) => button.textContent === "Retry route save").hidden, "No manual retry is needed");

    // Playing on while offline is allowed.
    const before = failedWrites;
    leave.click();
    await waitFor(() => document.querySelector(".level-button:not([disabled])"), "Mission select did not open");
    document.querySelector(".level-button:not([disabled])").click();
    await waitFor(() => document.querySelector(".game-frame"), "Another route should start in offline mode");

    serverReachable = true;
    window.dispatchEvent(new window.Event("online"));
    await waitFor(() => savedProgress, "Progress did not upload once the server was back", 4000);
    assert.equal(savedProgress["orbit-level-complete-0"], "1", "The offline route clear reached the account");
    await waitFor(() => /Back online/.test(document.querySelector(".offline-save-banner")?.textContent ?? ""), "Reconnection was not announced");
    assert.ok(failedWrites >= before);
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});

test("a single failed route save retries automatically without offline mode", async () => {
  const user = { username: "Pilot_7", role: "player", appearOffline: false };
  let writes = 0;
  const { dom, document, window, errors } = await createPage({
    "/api/auth/session": { user },
    "/api/settings": { goldenTimeLimitMs: 60000, rouletteTiers: [], updateLog: [], builtinLevelOverrides: { 0: OPEN_ROUTE } },
    "GET /api/account/progress": { progress: { "orbit-claims": "100", "orbit-powerups": JSON.stringify({ cannon: 3 }) } },
    "PUT /api/account/progress": ({ init }) => {
      writes++;
      if (writes === 1) return { status: 503, json: { error: "Progress service unavailable" } };
      return { progress: JSON.parse(init.body).progress };
    },
    "POST /api/runs": { status: 503, json: { error: "Service unavailable" } },
  });
  try {
    await waitFor(() => document.querySelector('[aria-label="Account: Pilot_7"]'), "Account did not load");
    await clearOpenRoute(document, window);
    await waitFor(() => /saved to your account/.test([...document.querySelectorAll(".win-screen .online-service-status")].map((item) => item.textContent).join(" ")), "The retry did not save the route", 5000);
    assert.equal(document.querySelector(".offline-save-banner"), null, "One failure does not switch to offline mode");
    assert.deepEqual(errors, []);
  } finally {
    dom.window.close();
  }
});
