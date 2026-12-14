import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import crypto from "node:crypto";
import { MongoClient, ObjectId } from "mongodb";

test("players can delete their own account only with their password and typed username", async () => {
  process.env.VERCEL = "1";
  process.env.DATABASE_MONGODB_URI = " ";
  process.env.DATABASE_URL = " ";
  process.env.MONGODB_URI = "mongodb://account-delete-test.example/test-db";
  process.env.OWNER_PASSWORD = "test-owner-password-1";
  process.env.ADDITIONAL_OWNER_PASSWORD = "test-owner-password-2";

  const userRecords = [];
  const sessionRecords = [];
  const progressRecords = [];
  const deletions = [];
  const sameId = (a, b) => a?.toString() === b?.toString();
  const generic = (name) => ({
    async dropIndex() { throw Object.assign(new Error("missing collection"), { code: 26 }); },
    async createIndex() {},
    async updateMany() {},
    async updateOne() { return { matchedCount: 1 }; },
    async insertOne() { return { insertedId: new ObjectId() }; },
    async deleteMany(filter) { deletions.push([name, filter]); return { deletedCount: 0 }; },
    async deleteOne(filter) { deletions.push([name, filter]); return { deletedCount: 0 }; },
    find() { return { toArray: async () => [] }; },
  });
  const users = {
    ...generic("users"),
    async insertOne(document) {
      const _id = new ObjectId();
      userRecords.push({ ...document, _id });
      return { insertedId: _id };
    },
    async findOne(filter) {
      return userRecords.find((user) => filter._id ? sameId(user._id, filter._id) : user.usernameNormalized === filter.usernameNormalized) ?? null;
    },
    async updateOne(filter, update) {
      const user = await this.findOne(filter);
      if (!user) return { matchedCount: 0 };
      Object.assign(user, update.$set ?? {});
      return { matchedCount: 1 };
    },
    async deleteOne(filter) {
      const index = userRecords.findIndex((user) => sameId(user._id, filter._id) && user.role !== filter.role?.$ne);
      if (index >= 0) userRecords.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
  };
  const sessions = {
    ...generic("user_sessions"),
    async insertOne(document) { sessionRecords.push(document); return { insertedId: new ObjectId() }; },
    async findOne(filter) { return sessionRecords.find((session) => session.tokenHash === filter.tokenHash && session.expiresAt > filter.expiresAt.$gt) ?? null; },
    async deleteMany(filter) {
      for (let index = sessionRecords.length - 1; index >= 0; index--) {
        if (filter.userId && sameId(sessionRecords[index].userId, filter.userId)) sessionRecords.splice(index, 1);
      }
    },
  };
  const progress = {
    ...generic("player_progress"),
    async findOne(filter) { return progressRecords.find((record) => sameId(record._id, filter._id)) ?? null; },
    async insertOne(document) { progressRecords.push(document); },
    async deleteOne(filter) {
      const index = progressRecords.findIndex((record) => sameId(record._id, filter._id));
      if (index >= 0) progressRecords.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
  };
  const others = new Map();
  const originalConnect = MongoClient.prototype.connect;
  const originalDb = MongoClient.prototype.db;
  MongoClient.prototype.connect = async function () { return this; };
  MongoClient.prototype.db = function () {
    return { collection(name) {
      if (name === "users") return users;
      if (name === "user_sessions") return sessions;
      if (name === "player_progress") return progress;
      if (!others.has(name)) others.set(name, generic(name));
      return others.get(name);
    } };
  };

  let server;
  try {
    const { default: handler } = await import("../api/router.mjs");
    server = createServer((req, res) => handler(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (route, options = {}) => fetch(`${origin}/api/router?_route=${route}`, options);
    const jsonHeaders = { origin, "content-type": "application/json" };
    const credentials = { username: "Leaving_Pilot", password: "private-test-password" };

    const originalRandomInt = crypto.randomInt;
    crypto.randomInt = (min, max) => (max === undefined ? 0 : min);
    let challenge;
    try {
      challenge = await (await request("auth/human-challenge", { headers: { origin } })).json();
    } finally {
      crypto.randomInt = originalRandomInt;
    }
    const answer = challenge.mode === "captcha" ? "AAAAAA" : "4";
    await new Promise((resolve) => setTimeout(resolve, 1250));
    const registered = await request("auth/register", {
      method: "POST", headers: jsonHeaders,
      body: JSON.stringify({ ...credentials, humanChallenge: { token: challenge.token, answer } }),
    });
    assert.equal(registered.status, 201);
    const cookie = registered.headers.get("set-cookie").split(";")[0];
    const userId = userRecords[0]._id;
    const remove = (body, headers = { ...jsonHeaders, cookie }) => request("account/delete", { method: "POST", headers, body: JSON.stringify(body) });

    assert.equal((await remove({ currentPassword: credentials.password, confirmUsername: credentials.username }, jsonHeaders)).status, 401, "Must be logged in");
    assert.equal((await remove({ currentPassword: credentials.password, confirmUsername: credentials.username }, { ...jsonHeaders, cookie, origin: "https://other.example" })).status, 403, "Must come from the site itself");
    assert.equal((await remove({ currentPassword: credentials.password })).status, 400, "Username confirmation is required");
    assert.equal((await remove({ currentPassword: credentials.password, confirmUsername: "leaving_pilot" })).status, 400, "Typed username must match exactly");
    assert.equal((await remove({ currentPassword: "wrong-password-123", confirmUsername: credentials.username })).status, 401, "Wrong password is refused");
    userRecords[0].role = "tester";
    assert.equal((await remove({ currentPassword: credentials.password, confirmUsername: credentials.username })).status, 403, "Staff accounts are refused");
    userRecords[0].role = "player";
    assert.equal(userRecords.length, 1, "Refused attempts must not delete anything");
    assert.equal(deletions.length, 0);

    const deleted = await remove({ currentPassword: credentials.password, confirmUsername: credentials.username });
    assert.equal(deleted.status, 204);
    assert.match(deleted.headers.get("set-cookie") ?? "", /Max-Age=0|Expires=Thu, 01 Jan 1970/i, "Session cookie is cleared");
    assert.equal(userRecords.length, 0, "User record is deleted");
    assert.equal(progressRecords.length, 0, "Progress is deleted");
    assert.equal(sessionRecords.length, 0, "Sessions are deleted");
    for (const name of ["leaderboard_entries", "friendships", "global_chat_messages", "profile_backups"]) {
      assert.ok(deletions.some(([collection, filter]) => collection === name && JSON.stringify(filter).includes(userId.toString())), `${name} was not cleaned up`);
    }
    const session = await request("auth/session", { headers: { cookie } });
    assert.equal((await session.json()).user, null);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
  }
});
