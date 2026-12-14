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


test("the Christmas Morning avatar can only be claimed once, on December 25, and only by the server", async () => {
  process.env.VERCEL = "1";
  process.env.DATABASE_MONGODB_URI = " ";
  process.env.DATABASE_URL = " ";
  process.env.MONGODB_URI = "mongodb://christmas-day-test.example/test-db";
  process.env.OWNER_PASSWORD = "test-owner-password-1";
  process.env.ADDITIONAL_OWNER_PASSWORD = "test-owner-password-2";

  const collections = new Map();
  const collection = (name) => {
    if (!collections.has(name)) collections.set(name, memoryCollection());
    return collections.get(name);
  };
  const users = collection("users");
  const sessions = collection("user_sessions");
  const makeUser = async (username) => {
    const { insertedId } = await users.insertOne({ username, usernameNormalized: username.toLowerCase(), role: "player", humanVerified: true });
    const token = crypto.randomBytes(32).toString("base64url");
    await sessions.insertOne({ tokenHash: crypto.createHash("sha256").update(token).digest("hex"), userId: insertedId, expiresAt: new Date(Date.now() + 3_600_000) });
    return { id: insertedId, cookie: `jacer_session=${token}` };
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
    const { isChristmasDaySomewhere, setChristmasDayClockForTests } = await import("../server/index.mjs");
    server = createServer((req, res) => router.default(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const call = async (route, { method = "GET", cookie, body } = {}) => {
      const response = await fetch(`${origin}/api/router?_route=${route}`, {
        method,
        headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    };
    const progressOf = (id) => collection("player_progress").records.find((record) => String(record._id) === String(id))?.data ?? {};

    // "December 25" counts while it is the 25th anywhere on Earth.
    assert.equal(isChristmasDaySomewhere(new Date("2026-12-24T09:59:00Z")), false);
    assert.equal(isChristmasDaySomewhere(new Date("2026-12-24T10:00:00Z")), true, "It is already the 25th in UTC+14");
    assert.equal(isChristmasDaySomewhere(new Date("2026-12-25T12:00:00Z")), true);
    assert.equal(isChristmasDaySomewhere(new Date("2026-12-26T11:59:00Z")), true, "It is still the 25th in UTC-12");
    assert.equal(isChristmasDaySomewhere(new Date("2026-12-26T12:00:00Z")), false);
    assert.equal(isChristmasDaySomewhere(new Date("2026-07-25T12:00:00Z")), false);

    const pilot = await makeUser("Gift_Pilot");
    assert.equal((await call("holiday/christmas-day-gift", { method: "POST" })).status, 401, "Must be logged in");

    setChristmasDayClockForTests(new Date("2026-12-14T12:00:00Z"));
    assert.equal((await call("holiday/christmas-day-gift", { method: "POST", cookie: pilot.cookie })).status, 403, "Not claimable before Christmas");

    // Players cannot give it to themselves through a normal progress save.
    await call("account/progress", { method: "PUT", cookie: pilot.cookie, body: { progress: {}, baseProgress: null, initializeOnly: true } });
    await call("account/progress", { method: "PUT", cookie: pilot.cookie, body: { progress: { "orbit-christmas-day-gift": "1" }, baseProgress: {} } });
    assert.notEqual(progressOf(pilot.id)["orbit-christmas-day-gift"], "1", "The gift key is server-owned");

    setChristmasDayClockForTests(new Date("2026-12-25T15:00:00Z"));
    const claimed = await call("holiday/christmas-day-gift", { method: "POST", cookie: pilot.cookie });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    assert.equal(claimed.body.progress["orbit-christmas-day-gift"], "1");
    assert.equal(progressOf(pilot.id)["orbit-christmas-day-gift"], "1");
    assert.equal((await call("holiday/christmas-day-gift", { method: "POST", cookie: pilot.cookie })).status, 409, "Only once");

    setChristmasDayClockForTests(new Date("2026-12-27T12:00:00Z"));
    const late = await makeUser("Late_Pilot");
    assert.equal((await call("holiday/christmas-day-gift", { method: "POST", cookie: late.cookie })).status, 403, "No catch-up after the 25th");
    setChristmasDayClockForTests(null);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
    MongoClient.prototype.startSession = originalStartSession;
  }
});
