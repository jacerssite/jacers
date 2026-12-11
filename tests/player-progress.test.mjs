// — Vslxped
import test from "node:test";
import assert from "node:assert/strict";
import { getSuspiciousPlayerMutation, hasCurrencyConflict, hasProgressConflict, initializePlayerProgress, isClientMutableProgressKey, sanitizeInitialPlayerProgress } from "../server/player-progress.mjs";

test("simultaneous currency changes are detected without blocking unrelated changes", () => {
  const baseline = { "orbit-claims": "100", "orbit-special-claims": "3" };
  assert.equal(hasCurrencyConflict({ ...baseline, "orbit-claims": "150" }, { ...baseline, "orbit-claims": "105" }, baseline), true);
  assert.equal(hasCurrencyConflict({ ...baseline, "orbit-claims": "105" }, { ...baseline, "orbit-claims": "105" }, baseline), true);
  assert.equal(hasCurrencyConflict({ ...baseline, "orbit-prestige": "1" }, { ...baseline, "orbit-claims": "105" }, baseline), true);
  assert.equal(hasCurrencyConflict({ ...baseline, "orbit-claims": "150" }, { ...baseline, "orbit-skin": "2" }, baseline), false);
  assert.equal(hasCurrencyConflict({ ...baseline, "orbit-claims": "150" }, { ...baseline, "orbit-special-claims": "4" }, baseline), false);
  assert.equal(hasCurrencyConflict(null, baseline, baseline), false);
});

test("a server-side profile edit cannot be overwritten by an older device save", () => {
  const baseline = { "orbit-skin": "1", "orbit-level-complete-0": "1" };
  assert.equal(hasProgressConflict({ ...baseline, "orbit-skin": "4" }, { ...baseline, "orbit-level-complete-1": "1" }, baseline), false);
  assert.equal(hasProgressConflict({ ...baseline, "orbit-skin": "4" }, { ...baseline, "orbit-skin": "2" }, baseline), true);
  assert.equal(hasProgressConflict(null, baseline, baseline), false);
});

test("player progress anti-cheat blocks forged unlocks, balance decreases, and unearned asteroids", () => {
  assert.match(
    getSuspiciousPlayerMutation({ "orbit-claims": "100" }, { "orbit-claims": "99" }),
    /server-owned/i,
  );
  assert.match(
    getSuspiciousPlayerMutation({}, { "orbit-unlock-skins": "1" }),
    /privileged progress key/i,
  );
  assert.match(
    getSuspiciousPlayerMutation({}, { "orbit-christmas-unlock-skin-26": "1" }),
    /privileged progress key/i,
  );
  assert.match(
    getSuspiciousPlayerMutation({ "orbit-claims": "100" }, { "orbit-claims": "101" }),
    /server-owned/i,
  );
  assert.match(getSuspiciousPlayerMutation(
    { "orbit-claims": "100", "orbit-asteroids-0": "[0]" },
    { "orbit-claims": "101", "orbit-asteroids-0": "[0,1]" },
  ), /server-owned/i);
  assert.match(
    getSuspiciousPlayerMutation(
      { "orbit-claims": "100", "orbit-asteroids-0": "[0]" },
      { "orbit-claims": "100", "orbit-asteroids-0": "[0,1]" },
    ),
    /collection history is server-owned/i,
  );
  assert.match(
    getSuspiciousPlayerMutation(
      { "orbit-special-claims": "0", "orbit-asteroids-0": "[0]" },
      { "orbit-special-claims": "20", "orbit-asteroids-0": "[0,1]" },
    ),
    /server-owned/i,
  );
});

test("normal player syncs use an explicit allowlist and cannot import inventory", () => {
  assert.equal(isClientMutableProgressKey("orbit-skin"), true);
  assert.equal(isClientMutableProgressKey("orbit-level-complete-3"), true);
  assert.equal(isClientMutableProgressKey("orbit-christmas-unlock-trail-21"), false);
  assert.equal(isClientMutableProgressKey("orbit-future-unlock-thing"), false);
  assert.match(
    getSuspiciousPlayerMutation({ "orbit-skin": "1" }, { "orbit-skin": "1", "orbit-future-unlock-thing": "1" }),
    /server-owned/i,
  );
  const initial = sanitizeInitialPlayerProgress({
    "orbit-skin": "1",
    "orbit-powerups": JSON.stringify({ shield: 99 }),
    "orbit-christmas-unlock-trail-21": "1",
  });
  assert.deepEqual(initial, { "orbit-skin": "1" });
});

test("one route completion can save its golden-time reward in the same sync", () => {
  assert.equal(getSuspiciousPlayerMutation({}, {
    "orbit-level-complete-3": "1",
    "orbit-golden-level-3": "1",
  }), null);
});

test("prestige resets only normal progress after every normal route is complete", () => {
  const normalRouteIndices = [
    ...Array.from({ length: 12 }, (_, index) => index),
    18,
    19,
    ...Array.from({ length: 6 }, (_, index) => index + 30),
  ];
  const completedNormalRoutes = Object.fromEntries(normalRouteIndices.map((index) => [
    `orbit-level-complete-${index}`, "1",
  ]));
  const existing = {
    ...completedNormalRoutes,
    "orbit-claims": "50",
    "orbit-special-claims": "4",
    "orbit-level-2": "1",
    "orbit-best-2": "1200",
    "orbit-level-complete-12": "1",
    "orbit-asteroids-12": "[0,1]",
    "orbit-level-complete-13": "1",
    "orbit-level-complete-20": "1",
    "orbit-asteroids-20": "[0,1]",
  };
  const attemptedReset = {
    ...existing,
    "orbit-claims": "0",
    "orbit-special-claims": "0",
    "orbit-prestige": "1",
    "orbit-prestige-world-unlocked": "1",
    "orbit-level-0": "1",
  };
  for (const index of normalRouteIndices) {
    delete attemptedReset[`orbit-level-complete-${index}`];
    delete attemptedReset[`orbit-level-${index}`];
    delete attemptedReset[`orbit-best-${index}`];
    delete attemptedReset[`orbit-golden-level-${index}`];
    delete attemptedReset[`orbit-level-claims-${index}`];
    delete attemptedReset[`orbit-asteroids-${index}`];
  }
  attemptedReset["orbit-level-0"] = "1";
  assert.match(
    getSuspiciousPlayerMutation({ ...existing, "orbit-level-complete-11": undefined }, attemptedReset),
    /every normal route/i,
  );
  assert.equal(getSuspiciousPlayerMutation(existing, attemptedReset), null);

  const erasedSecretProgress = { ...attemptedReset };
  delete erasedSecretProgress["orbit-asteroids-12"];
  assert.match(getSuspiciousPlayerMutation(existing, erasedSecretProgress), /unexpected progress changes/i);
  const erasedLaterSecretProgress = { ...attemptedReset };
  delete erasedLaterSecretProgress["orbit-asteroids-20"];
  assert.match(getSuspiciousPlayerMutation(existing, erasedLaterSecretProgress), /unexpected progress changes/i);
});

test("client saves cannot rewrite expired secret route collection history", () => {
  const completedAt = Date.now() - (31 * 60 * 1000);
  const existing = {
    "orbit-special-claims": "6",
    "orbit-asteroids-12": "[0,1,2,3,4,5]",
    "orbit-secret-cooldown-eclipse": String(completedAt),
  };
  assert.match(
    getSuspiciousPlayerMutation(existing, { "orbit-special-claims": "6" }),
    /collection history is server-owned/i,
  );
  assert.match(
    getSuspiciousPlayerMutation(
      { ...existing, "orbit-asteroids-0": "[0]" },
      { "orbit-special-claims": "6" },
    ),
    /server-owned/i,
  );
});

test("moderator progress stays behind the normal anti-cheat boundary", () => {
  assert.match(
    getSuspiciousPlayerMutation({ "orbit-claims": "100" }, { "orbit-claims": "100", "orbit-unlock-skins": "1" }, "moderator"),
    /privileged progress key/i,
  );
  assert.equal(sanitizeInitialPlayerProgress({ "orbit-claims": "999999" }, "moderator")["orbit-claims"], undefined);
  assert.equal(sanitizeInitialPlayerProgress({ "orbit-claims": "999999" }, "player")["orbit-claims"], undefined);
});

test("first progress save initializes only when the account has no saved record", async () => {
  let inserted;
  const guest = { "orbit-claims": "3" };
  const result = await initializePlayerProgress({ async insertOne(document) { inserted = document; } }, "player", guest);
  assert.deepEqual(result, guest);
  assert.deepEqual(inserted.data, guest);
  assert.equal(inserted.revision, 1);
});

test("concurrent progress initialization preserves an existing account and reports invalid data", async () => {
  const duplicate = Object.assign(new Error("duplicate"), { code: 11000 });
  let existing = { data: { "orbit-claims": "90", "orbit-skin": "2" } };
  const collection = { async insertOne() { throw duplicate; }, async findOne() { return existing; } };
  assert.deepEqual(await initializePlayerProgress(collection, "player", { "orbit-claims": "3" }), existing.data);
  existing = { data: { "orbit-password": "not allowed" } };
  assert.equal(await initializePlayerProgress(collection, "player", {}), null);
  existing = null;
  await assert.rejects(initializePlayerProgress(collection, "player", {}), (error) => error === duplicate);
  const denied = new Error("not authorized");
  await assert.rejects(initializePlayerProgress({ async insertOne() { throw denied; } }, "player", {}), (error) => error === denied);
});

test("screen and device preferences never block a player's save", () => {
  const existing = { "orbit-claims": "10", "orbit-level-complete-0": "1" };
  const uiOnly = {
    ...existing,
    "orbit-account-tab": "overview",
    "orbit-player-settings-tab": "gameplay",
    "orbit-owner-panel-tab": "users",
    "orbit-roulette-spin-amount": "5",
    "orbit-portal-location-nebula": "{\"source\":\"Vega Outpost\",\"index\":5,\"y\":68}",
  };
  assert.equal(getSuspiciousPlayerMutation(existing, uiOnly), null, "Adding UI preferences is allowed");
  assert.equal(getSuspiciousPlayerMutation(uiOnly, existing), null, "Removing UI preferences is allowed");
  assert.match(getSuspiciousPlayerMutation(existing, { ...existing, "orbit-made-up-key": "1" }), /server-owned/, "Other unknown keys stay blocked");
});

test("a prestige reset is accepted alongside screen and device preferences", () => {
  const normalRouteIndices = [
    ...Array.from({ length: 12 }, (_, index) => index),
    18,
    19,
    ...Array.from({ length: 6 }, (_, index) => index + 30),
  ];
  const existing = {
    ...Object.fromEntries(normalRouteIndices.map((index) => [`orbit-level-complete-${index}`, "1"])),
    "orbit-claims": "120",
    "orbit-special-claims": "6",
  };
  const reset = {
    "orbit-claims": "0",
    "orbit-special-claims": "0",
    "orbit-prestige": "1",
    "orbit-prestige-world-unlocked": "1",
    "orbit-level-0": "1",
    "orbit-account-tab": "overview",
    "orbit-portal-location-archive": "{\"source\":\"Graviton Rift\",\"index\":3,\"y\":68}",
  };
  assert.equal(getSuspiciousPlayerMutation(existing, reset), null);
  assert.match(getSuspiciousPlayerMutation(existing, { ...reset, "orbit-made-up-key": "1" }), /unexpected progress changes/);
});
