import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer } from "node:http";
import { MongoClient, ObjectId } from "mongodb";

// A tiny in-memory stand-in for the Mongo collections these routes use.
const same = (a, b) => (a instanceof ObjectId || b instanceof ObjectId) ? String(a) === String(b) : a === b;
function matches(document, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = document[key];
    if (expected && typeof expected === "object" && !(expected instanceof ObjectId) && !(expected instanceof Date)) {
      if ("$in" in expected) return expected.$in.some((value) => same(actual, value));
      if ("$gt" in expected) return actual > expected.$gt;
      if ("$ne" in expected) return !same(actual, expected.$ne);
      if ("$exists" in expected) return (actual !== undefined) === expected.$exists;
    }
    if (Array.isArray(actual)) return actual.some((value) => same(value, expected));
    return same(actual, expected);
  });
}
function memoryCollection(records = []) {
  return {
    records,
    async dropIndex() { throw Object.assign(new Error("missing"), { code: 26 }); },
    async createIndex() {},
    async findOne(filter) { return records.find((record) => matches(record, filter)) ?? null; },
    find(filter) {
      let result = records.filter((record) => matches(record, filter));
      const cursor = {
        sort(order) {
          const [[field, direction]] = Object.entries(order);
          result = [...result].sort((a, b) => ((a[field] ?? 0) > (b[field] ?? 0) ? 1 : -1) * direction);
          return cursor;
        },
        limit(count) { result = result.slice(0, count); return cursor; },
        async toArray() { return result; },
      };
      return cursor;
    },
    async countDocuments(filter) { return records.filter((record) => matches(record, filter)).length; },
    async insertOne(document) {
      const _id = document._id ?? new ObjectId();
      records.push({ ...document, _id });
      return { insertedId: _id };
    },
    async updateOne(filter, update, options = {}) {
      let record = records.find((item) => matches(item, filter));
      if (!record && options.upsert) {
        record = { _id: filter._id ?? new ObjectId() };
        records.push(record);
        Object.assign(record, update.$set ?? {});
        for (const [key, amount] of Object.entries(update.$inc ?? {})) record[key] = (record[key] ?? 0) + amount;
        return { matchedCount: 0, upsertedCount: 1 };
      }
      if (!record) return { matchedCount: 0 };
      Object.assign(record, update.$set ?? {});
      for (const key of Object.keys(update.$unset ?? {})) delete record[key];
      for (const [key, amount] of Object.entries(update.$inc ?? {})) record[key] = (record[key] ?? 0) + amount;
      for (const [key, value] of Object.entries(update.$addToSet ?? {})) {
        record[key] = record[key] ?? [];
        if (!record[key].some((item) => same(item, value))) record[key].push(value);
      }
      for (const [key, value] of Object.entries(update.$pull ?? {})) record[key] = (record[key] ?? []).filter((item) => !same(item, value));
      return { matchedCount: 1 };
    },
    async updateMany() { return { matchedCount: 0 }; },
    async deleteOne(filter) {
      const index = records.findIndex((record) => matches(record, filter));
      if (index >= 0) records.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
    async deleteMany() { return { deletedCount: 0 }; },
  };
}


test("owners set up the Stripe webhook from the Control Center without ever seeing its secret", async () => {
  process.env.VERCEL = "1";
  process.env.DATABASE_MONGODB_URI = " ";
  process.env.DATABASE_URL = " ";
  process.env.MONGODB_URI = "mongodb://store-webhook-test.example/test-db";
  process.env.OWNER_PASSWORD = "test-owner-password-1";
  process.env.ADDITIONAL_OWNER_PASSWORD = "test-owner-password-2";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake_for_unit_tests";
  delete process.env.STRIPE_WEBHOOK_SECRET;

  const collections = new Map();
  const collection = (name) => {
    if (!collections.has(name)) collections.set(name, memoryCollection());
    return collections.get(name);
  };
  const makeUser = async (username, role) => {
    const { insertedId } = await collection("users").insertOne({ username, usernameNormalized: username.toLowerCase(), role, humanVerified: true });
    const token = crypto.randomBytes(32).toString("base64url");
    await collection("user_sessions").insertOne({ tokenHash: crypto.createHash("sha256").update(token).digest("hex"), userId: insertedId, expiresAt: new Date(Date.now() + 3_600_000) });
    return { id: insertedId, cookie: `jacer_session=${token}` };
  };

  const endpoints = [];
  const deleted = [];
  const signedWith = [];
  const fakeStripe = {
    checkout: { sessions: { async create() { throw new Error("unused"); }, async retrieve() { return null; } } },
    webhookEndpoints: {
      async list() { return { data: endpoints.filter((endpoint) => !deleted.includes(endpoint.id)) }; },
      async create(params) {
        const endpoint = { id: `we_${endpoints.length + 1}`, secret: `whsec_generated_${endpoints.length + 1}`, ...params };
        endpoints.push(endpoint);
        return endpoint;
      },
      async del(id) { deleted.push(id); return { id, deleted: true }; },
    },
    webhooks: {
      constructEvent(body, signature, secret) {
        signedWith.push(secret);
        if (signature !== "valid-signature") throw new Error("bad signature");
        return JSON.parse(Buffer.from(body).toString("utf8"));
      },
    },
  };

  const originalConnect = MongoClient.prototype.connect;
  const originalDb = MongoClient.prototype.db;
  MongoClient.prototype.connect = async function () { return this; };
  MongoClient.prototype.db = function () { return { collection }; };

  let server;
  try {
    const router = await import("../api/router.mjs");
    const { setStripeClientForTests } = await import("../server/index.mjs");
    setStripeClientForTests(fakeStripe);
    server = createServer((req, res) => router.default(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const httpsOrigin = `https://127.0.0.1:${server.address().port}`;
    const call = async (route, { method = "GET", cookie, body, headers = {} } = {}) => {
      const response = await fetch(`${base}/api/router?_route=${route}`, {
        method,
        headers: { origin: httpsOrigin, "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, text };
    };

    const owner = await makeUser("Owner_Test", "owner");
    const player = await makeUser("Player_Test", "player");
    const event = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_unknown_session" } } });

    assert.equal((await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "valid-signature" } })).status, 503, "Webhook is off until it is set up");
    assert.equal((await call("admin/store", { cookie: player.cookie })).status, 403);
    assert.equal((await call("admin/store/webhook", { method: "POST", cookie: player.cookie, body: {} })).status, 403, "Only owners can set it up");
    assert.equal((await call("admin/store", { cookie: owner.cookie })).body.webhook.configured, false);

    const setup = await call("admin/store/webhook", { method: "POST", cookie: owner.cookie, body: {} });
    assert.equal(setup.status, 200);
    assert.equal(setup.body.webhook.url, `${httpsOrigin}/api/store/webhook`);
    assert.doesNotMatch(setup.text, /whsec_/, "The signing secret is never sent to the browser");
    assert.deepEqual(endpoints[0].enabled_events, ["checkout.session.completed", "checkout.session.async_payment_succeeded"]);
    const status = await call("admin/store", { cookie: owner.cookie });
    assert.equal(status.body.webhook.configured, true);
    assert.equal(status.body.mode, "test");
    assert.doesNotMatch(status.text, /whsec_/);

    assert.equal((await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "forged" } })).status, 400);
    assert.equal((await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "valid-signature" } })).status, 200);
    assert.equal(signedWith.at(-1), "whsec_generated_1", "Webhooks are checked with the stored secret");

    // Pressing the button again replaces the old endpoint instead of piling up.
    await call("admin/store/webhook", { method: "POST", cookie: owner.cookie, body: {} });
    assert.deepEqual(deleted, ["we_1"]);
    await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "valid-signature" } });
    assert.equal(signedWith.at(-1), "whsec_generated_2");

    // The Vercel integration keeps STRIPE_SECRET_KEY on the sandbox, so the
    // live key is added by hand as STRIPE_LIVE_SECRET_KEY and wins. A test
    // STRIPE_WEBHOOK_SECRET must not be used to check live webhooks.
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_sandbox_env_secret";
    process.env.STRIPE_LIVE_SECRET_KEY = "sk_live_fake_for_unit_tests";
    setStripeClientForTests(fakeStripe);
    const live = await call("admin/store", { cookie: owner.cookie });
    assert.equal(live.body.mode, "live");
    assert.equal(live.body.webhook.configured, false, "Live mode needs its own webhook");
    assert.equal((await call("store/products")).body.enabled, false, "The store stays off until STORE_ENABLED is set");
    process.env.STORE_ENABLED = "true";
    assert.equal((await call("store/products")).body.enabled, true, "The store opens for players with the live key");
    assert.equal((await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "valid-signature" } })).status, 503);
    await call("admin/store/webhook", { method: "POST", cookie: owner.cookie, body: {} });
    await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "valid-signature" } });
    assert.equal(signedWith.at(-1), "whsec_generated_3", "Live webhooks are checked with the live secret");
    process.env.STRIPE_LIVE_WEBHOOK_SECRET = "whsec_live_env_secret";
    await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "valid-signature" } });
    assert.equal(signedWith.at(-1), "whsec_live_env_secret");
  } finally {
    delete process.env.STRIPE_LIVE_SECRET_KEY;
    delete process.env.STORE_ENABLED;
    delete process.env.STRIPE_LIVE_WEBHOOK_SECRET;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
  }
});
