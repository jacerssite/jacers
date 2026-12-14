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
    async updateOne(filter, update) {
      const record = records.find((item) => matches(item, filter));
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

const level = (overrides = {}) => ({
  name: "Comet Alley",
  briefing: "Hop the comet walls and dodge the patrol.",
  length: 30,
  asteroids: [4, 9],
  specialAsteroids: [9],
  portals: [12],
  walls: [5, 10, 15],
  enemies: [8],
  spikes: [12],
  gravity: [],
  secret: true,
  secretId: "sneaky",
  ...overrides,
});

test("players build community levels that staff approve before anyone else can play them", async () => {
  process.env.VERCEL = "1";
  process.env.DATABASE_MONGODB_URI = " ";
  process.env.DATABASE_URL = " ";
  process.env.MONGODB_URI = "mongodb://community-levels-test.example/test-db";
  process.env.OWNER_PASSWORD = "test-owner-password-1";
  process.env.ADDITIONAL_OWNER_PASSWORD = "test-owner-password-2";

  const collections = new Map();
  const collection = (name) => {
    if (!collections.has(name)) collections.set(name, memoryCollection());
    return collections.get(name);
  };
  const users = collection("users");
  const sessions = collection("user_sessions");
  const makeUser = async (username, role = "player", extra = {}) => {
    const { insertedId } = await users.insertOne({ username, usernameNormalized: username.toLowerCase(), role, humanVerified: true, ...extra });
    const token = crypto.randomBytes(32).toString("base64url");
    await sessions.insertOne({ tokenHash: crypto.createHash("sha256").update(token).digest("hex"), userId: insertedId, expiresAt: new Date(Date.now() + 3_600_000) });
    return { id: insertedId, cookie: `jacer_session=${token}` };
  };

  const originalConnect = MongoClient.prototype.connect;
  const originalDb = MongoClient.prototype.db;
  MongoClient.prototype.connect = async function () { return this; };
  MongoClient.prototype.db = function () { return { collection }; };

  let server;
  try {
    const { default: handler } = await import("../api/router.mjs");
    server = createServer((req, res) => handler(req, res));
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

    const author = await makeUser("Builder_Pilot");
    const other = await makeUser("Other_Pilot");
    const reviewer = await makeUser("Route_Maker", "level-maker");
    const muted = await makeUser("Muted_Pilot", "player", { chatMuted: true });
    const unverified = await makeUser("New_Pilot", "player", { humanVerified: false });

    assert.equal((await call("community-levels", { method: "POST", body: { level: level() } })).status, 401, "Must be logged in to save");
    assert.equal((await call("community-levels", { method: "POST", cookie: muted.cookie, body: { level: level() } })).status, 403, "Muted players cannot share text");
    assert.equal((await call("community-levels", { method: "POST", cookie: unverified.cookie, body: { level: level() } })).status, 403, "Human check is required");
    assert.equal((await call("community-levels", { method: "POST", cookie: author.cookie, body: { level: level({ walls: [], enemies: [], spikes: [] }) } })).status, 400, "Empty routes are refused");
    assert.equal((await call("community-levels", { method: "POST", cookie: author.cookie, body: { level: level({ name: "<b>hi</b>" }) } })).status, 400, "HTML is refused");
    const blockedWord = Buffer.from("ZnVjaw", "base64url").toString("utf8");
    const blocked = await call("community-levels", { method: "POST", cookie: author.cookie, body: { level: level({ name: `${blockedWord} run` }) } });
    assert.equal(blocked.status, 400, "Blocked words in names are refused");
    assert.match(blocked.body.error, /blocked words/);

    const created = await call("community-levels", { method: "POST", cookie: author.cookie, body: { level: level({ theme: "nebula" }) } });
    assert.equal(created.status, 201);
    const id = created.body.level.id;
    assert.equal(created.body.level.status, "draft");
    assert.equal(created.body.level.authorName, "Builder_Pilot");
    const stored = created.body.level.level;
    assert.deepEqual(stored.asteroids, [], "Community levels never carry reward asteroids");
    for (const field of ["specialAsteroids", "portals", "secret", "secretId"]) assert.equal(stored[field], undefined, `${field} must be stripped`);
    assert.equal(stored.theme, "nebula");

    assert.deepEqual((await call("community-levels")).body.levels, [], "Drafts are not public");
    assert.equal((await call(`community-levels/${id}`, { method: "PUT", cookie: other.cookie, body: { level: level() } })).status, 404, "Players cannot edit someone else's level");
    assert.equal((await call(`community-levels/${id}/submit`, { method: "POST", cookie: other.cookie })).status, 404);

    const submitted = await call(`community-levels/${id}/submit`, { method: "POST", cookie: author.cookie });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.body.level.status, "pending");
    assert.equal((await call(`community-levels/${id}`, { method: "PUT", cookie: author.cookie, body: { level: level() } })).status, 409, "Pending levels are locked");

    assert.equal((await call("admin/community-levels", { cookie: other.cookie })).status, 403, "Players cannot open the review queue");
    const queue = await call("admin/community-levels", { cookie: reviewer.cookie });
    assert.equal(queue.status, 200);
    assert.deepEqual(queue.body.levels.map((item) => item.id), [id]);
    assert.equal((await call(`admin/community-levels/${id}/review`, { method: "POST", cookie: other.cookie, body: { decision: "approve" } })).status, 403);
    assert.equal((await call(`admin/community-levels/${id}/review`, { method: "POST", cookie: reviewer.cookie, body: { decision: "reject" } })).status, 400, "A rejection needs a note");

    const rejected = await call(`admin/community-levels/${id}/review`, { method: "POST", cookie: reviewer.cookie, body: { decision: "reject", note: "Add a safe landing after the spikes." } });
    assert.equal(rejected.status, 200);
    const mine = await call("community-levels/mine", { cookie: author.cookie });
    assert.equal(mine.body.levels[0].status, "rejected");
    assert.equal(mine.body.levels[0].reviewNote, "Add a safe landing after the spikes.");

    assert.equal((await call(`community-levels/${id}`, { method: "PUT", cookie: author.cookie, body: { level: level({ spikes: [12, 20] }) } })).status, 200);
    assert.equal((await call(`community-levels/${id}/submit`, { method: "POST", cookie: author.cookie })).status, 200);
    assert.equal((await call(`admin/community-levels/${id}/review`, { method: "POST", cookie: reviewer.cookie, body: { decision: "approve" } })).status, 200);

    const published = await call("community-levels");
    assert.equal(published.body.levels.length, 1);
    assert.equal(published.body.levels[0].id, id);
    assert.deepEqual(published.body.levels[0].level.spikes, [12, 20]);

    assert.equal((await call(`community-levels/${id}/play`, { method: "POST" })).status, 200);
    const liked = await call(`community-levels/${id}/like`, { method: "POST", cookie: other.cookie, body: { liked: true } });
    assert.equal(liked.body.level.likes, 1);
    assert.equal(liked.body.level.likedByMe, true);
    const again = await call(`community-levels/${id}/like`, { method: "POST", cookie: other.cookie, body: { liked: true } });
    assert.equal(again.body.level.likes, 1, "A player can only like a level once");
    assert.equal(again.body.level.plays, 1);

    const edited = await call(`community-levels/${id}`, { method: "PUT", cookie: author.cookie, body: { level: level({ name: "Comet Alley II" }) } });
    assert.equal(edited.body.level.status, "draft", "Editing a published level sends it back for review");
    assert.deepEqual((await call("community-levels")).body.levels, []);

    assert.equal((await call(`community-levels/${id}`, { method: "DELETE", cookie: other.cookie })).status, 404, "Players cannot delete someone else's level");
    assert.equal((await call(`community-levels/${id}`, { method: "DELETE", cookie: author.cookie })).status, 204);
    assert.equal(collection("community_levels").records.length, 0);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
  }
});
