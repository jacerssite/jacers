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


test("store purchases go through Stripe Checkout and are granted once, only after payment", async () => {
  process.env.VERCEL = "1";
  process.env.DATABASE_MONGODB_URI = " ";
  process.env.DATABASE_URL = " ";
  process.env.MONGODB_URI = "mongodb://store-test.example/test-db";
  process.env.OWNER_PASSWORD = "test-owner-password-1";
  process.env.ADDITIONAL_OWNER_PASSWORD = "test-owner-password-2";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake_for_unit_tests";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_fake_for_unit_tests";

  const collections = new Map();
  const collection = (name) => {
    if (!collections.has(name)) collections.set(name, memoryCollection());
    return collections.get(name);
  };
  const users = collection("users");
  const sessions = collection("user_sessions");
  const makeUser = async (username, role = "player") => {
    const { insertedId } = await users.insertOne({ username, usernameNormalized: username.toLowerCase(), role, humanVerified: true });
    const token = crypto.randomBytes(32).toString("base64url");
    await sessions.insertOne({ tokenHash: crypto.createHash("sha256").update(token).digest("hex"), userId: insertedId, expiresAt: new Date(Date.now() + 3_600_000) });
    return { id: insertedId, cookie: `jacer_session=${token}` };
  };

  // Fake Stripe: remembers created sessions; tests flip them to paid.
  const checkouts = new Map();
  let created = 0;
  const fakeStripe = {
    checkout: { sessions: {
      async create(params) {
        const id = `cs_test_${String(++created).padStart(12, "0")}`;
        const checkout = { id, url: `https://checkout.stripe.test/${id}`, payment_status: "unpaid", amount_total: params.line_items[0].price_data.unit_amount, currency: params.line_items[0].price_data.currency, metadata: params.metadata, params };
        checkouts.set(id, checkout);
        return checkout;
      },
      async retrieve(id) { return checkouts.get(id); },
    } },
    webhooks: {
      constructEvent(body, signature) {
        if (signature !== "valid-signature") throw new Error("bad signature");
        return JSON.parse(Buffer.from(body).toString("utf8"));
      },
    },
  };

  const originalConnect = MongoClient.prototype.connect;
  const originalDb = MongoClient.prototype.db;
  const originalStartSession = MongoClient.prototype.startSession;
  MongoClient.prototype.connect = async function () { return this; };
  MongoClient.prototype.db = function () { return { collection }; };
  MongoClient.prototype.startSession = function () { return { withTransaction: async (work) => work(), endSession: async () => {} }; };

  let server;
  try {
    const router = await import("../api/router.mjs");
    const { setStripeClientForTests } = await import("../server/index.mjs");
    setStripeClientForTests(fakeStripe);
    server = createServer((req, res) => router.default(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const call = async (route, { method = "GET", cookie, body, headers = {} } = {}) => {
      const response = await fetch(`${origin}/api/router?_route=${route}`, {
        method,
        headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    };
    const progressOf = (id) => collection("player_progress").records.find((record) => String(record._id) === String(id))?.data ?? {};

    const buyer = await makeUser("Buyer_Pilot");
    const other = await makeUser("Other_Pilot");
    const owner = await makeUser("Store_Owner", "owner");

    // Until the owner turns STORE_ENABLED on, the store is hidden from
    // everyone, owners included, and nobody can start a checkout.
    delete process.env.STORE_ENABLED;
    for (const cookie of [undefined, buyer.cookie, owner.cookie]) {
      const off = await call("store/products", { cookie });
      assert.equal(off.body.enabled, false, JSON.stringify(off));
      assert.deepEqual(off.body.products, []);
    }
    assert.equal((await call("store/checkout", { method: "POST", cookie: owner.cookie, body: { productId: "asteroid-pouch" } })).status, 503, "Even owners cannot buy while the store is off");
    process.env.STORE_ENABLED = "true";

    // In test mode the store is hidden from players and guests; only owners
    // can see it and run test purchases.
    for (const cookie of [undefined, buyer.cookie]) {
      const hidden = await call("store/products", { cookie });
      assert.equal(hidden.body.enabled, false, JSON.stringify(hidden));
      assert.deepEqual(hidden.body.products, []);
    }
    assert.equal((await call("store/checkout", { method: "POST", cookie: buyer.cookie, body: { productId: "asteroid-pouch" } })).status, 503, "Players cannot buy while Stripe is in test mode");
    const ownerPreview = await call("store/products", { cookie: owner.cookie });
    assert.equal(ownerPreview.body.enabled, true);
    assert.equal(ownerPreview.body.testMode, true);
    assert.ok(ownerPreview.body.products.length > 0);
    assert.equal((await call("store/checkout", { method: "POST", cookie: owner.cookie, body: { productId: "asteroid-pouch" } })).status, 200, "Owners can run test purchases");
    checkouts.clear();

    // With a live key the store opens for everyone.
    process.env.STRIPE_SECRET_KEY = "sk_live_fake_for_unit_tests";
    setStripeClientForTests(fakeStripe);
    const catalog = await call("store/products");
    assert.equal(catalog.body.enabled, true, JSON.stringify(catalog));
    assert.equal(catalog.body.testMode, false);
    assert.ok(catalog.body.products.some((product) => product.id === "asteroid-crate" && product.priceCents === 299));

    assert.equal((await call("store/checkout", { method: "POST", body: { productId: "asteroid-crate" } })).status, 401, "Must be logged in");
    assert.equal((await call("store/checkout", { method: "POST", cookie: buyer.cookie, body: { productId: "free-money" } })).status, 400);
    const crate = await call("store/checkout", { method: "POST", cookie: buyer.cookie, body: { productId: "asteroid-crate", priceCents: 1 } });
    assert.equal(crate.status, 200);
    assert.match(crate.body.url, /^https:\/\/checkout\.stripe\.test\//);
    const crateId = [...checkouts.keys()][0];
    assert.equal(checkouts.get(crateId).amount_total, 299, "The client cannot choose the price");
    assert.match(checkouts.get(crateId).params.success_url, /session_id=\{CHECKOUT_SESSION_ID\}/);

    const early = await call("store/confirm", { method: "POST", cookie: buyer.cookie, body: { sessionId: crateId } });
    assert.equal(early.status, 202, "Nothing is granted before Stripe says paid");
    assert.equal(progressOf(buyer.id)["orbit-claims"], undefined);
    assert.equal((await call("store/confirm", { method: "POST", cookie: other.cookie, body: { sessionId: crateId } })).status, 404, "Players cannot claim someone else's purchase");

    checkouts.get(crateId).payment_status = "paid";
    const confirmed = await call("store/confirm", { method: "POST", cookie: buyer.cookie, body: { sessionId: crateId } });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.progress["orbit-claims"], "350");
    const event = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: crateId } } });
    assert.equal((await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "forged" } })).status, 400, "Unsigned webhooks are refused");
    assert.equal((await call("store/webhook", { method: "POST", body: event, headers: { "stripe-signature": "valid-signature" } })).status, 200);
    await call("store/confirm", { method: "POST", cookie: buyer.cookie, body: { sessionId: crateId } });
    assert.equal(progressOf(buyer.id)["orbit-claims"], "350", "A purchase is granted exactly once");

    const supporter = await call("store/checkout", { method: "POST", cookie: buyer.cookie, body: { productId: "supporter-pack" } });
    const supporterId = [...checkouts.keys()][1];
    assert.equal(supporter.status, 200);
    checkouts.get(supporterId).payment_status = "paid";
    const webhook = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: supporterId } } });
    assert.equal((await call("store/webhook", { method: "POST", body: webhook, headers: { "stripe-signature": "valid-signature" } })).status, 200);
    const after = progressOf(buyer.id);
    assert.equal(after["orbit-claims"], "850");
    assert.equal(after["orbit-special-claims"], "15");
    assert.equal(after["orbit-supporter"], "1");
    assert.deepEqual(JSON.parse(after["orbit-powerups"]), { shield: 5, boost: 5, rapid: 5, cannon: 5 });
    assert.equal((await call("store/checkout", { method: "POST", cookie: buyer.cookie, body: { productId: "supporter-pack" } })).status, 409, "Supporter Pack is once per account");
    assert.equal((await call("store/products", { cookie: buyer.cookie })).body.products.find((product) => product.id === "supporter-pack").owned, true);

    // A tampered session (wrong amount) is never granted.
    await call("store/checkout", { method: "POST", cookie: other.cookie, body: { productId: "asteroid-vault" } });
    const vaultId = [...checkouts.keys()][2];
    Object.assign(checkouts.get(vaultId), { payment_status: "paid", amount_total: 1 });
    assert.equal((await call("store/confirm", { method: "POST", cookie: other.cookie, body: { sessionId: vaultId } })).status, 409);
    assert.equal(progressOf(other.id)["orbit-claims"], undefined);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
    MongoClient.prototype.startSession = originalStartSession;
    delete process.env.STORE_ENABLED;
  }
});
