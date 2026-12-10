// — Vslxped
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { MongoClient, ObjectId } from "mongodb";

test("player search finds usernames by prefix and reports each player's relationship to the viewer", async () => {
  process.env.VERCEL = "1";
  process.env.DATABASE_MONGODB_URI = " ";
  process.env.DATABASE_URL = " ";
  process.env.MONGODB_URI = "mongodb://player-search-test.example/test-db";
  process.env.OWNER_PASSWORD = "test-owner-password-1";
  process.env.ADDITIONAL_OWNER_PASSWORD = "test-owner-password-2";

  const person = (username, extra = {}) => ({ _id: new ObjectId(), username, usernameNormalized: username.toLowerCase(), role: "player", banned: false, ...extra });
  const viewer = person("Alpha_Me");
  const none = person("Alpha_One");
  const friend = person("Alpha_Two");
  const outgoing = person("Alpha_Three");
  const incoming = person("Alpha_Four");
  const blockedByViewer = person("Alpha_Five");
  const blockedViewer = person("Alpha_Six");
  const closed = person("Alpha_Seven", { allowFriendRequests: false });
  const banned = person("Alpha_Eight", { banned: true });
  const unrelated = person("Beta_Pilot");
  const everyone = [viewer, none, friend, outgoing, incoming, blockedByViewer, blockedViewer, closed, banned, unrelated];

  const pairKey = (first, second) => [first._id.toHexString(), second._id.toHexString()].sort().join(":");
  const friendships = [
    { pairKey: pairKey(viewer, friend), status: "accepted", userIds: [viewer._id, friend._id], requestedBy: viewer._id },
    { pairKey: pairKey(viewer, outgoing), status: "pending", userIds: [viewer._id, outgoing._id], requestedBy: viewer._id },
    { pairKey: pairKey(viewer, incoming), status: "pending", userIds: [viewer._id, incoming._id], requestedBy: incoming._id },
  ];
  const blocks = [
    { blockerId: viewer._id, blockedId: blockedByViewer._id },
    { blockerId: blockedViewer._id, blockedId: viewer._id },
  ];
  const sameId = (a, b) => a?.toString() === b?.toString();

  const generic = {
    async dropIndex() { throw Object.assign(new Error("missing collection"), { code: 26 }); },
    async createIndex() {},
    async updateMany() {},
    async updateOne() { return { matchedCount: 1 }; },
    find() { return { async toArray() { return []; } }; },
  };
  const users = {
    ...generic,
    async findOne(filter) { return everyone.find((user) => sameId(user._id, filter._id)) ?? null; },
    find(filter) {
      const pattern = new RegExp(filter.usernameNormalized.$regex);
      const excluded = filter._id.$nin;
      const matches = everyone
        .filter((user) => !excluded.some((id) => sameId(id, user._id)))
        .filter((user) => pattern.test(user.usernameNormalized) && user.banned !== true && filter.role.$in.includes(user.role));
      return { sort() { return this; }, limit() { return this; }, async toArray() { return [...matches].sort((a, b) => a.usernameNormalized.localeCompare(b.usernameNormalized)); } };
    },
  };
  const sessions = {
    ...generic,
    async findOne() { return { userId: viewer._id, expiresAt: new Date(Date.now() + 60000) }; },
  };
  const userBlocks = {
    ...generic,
    find(filter) {
      const rows = blocks.filter((row) => filter.blockedId ? sameId(row.blockedId, filter.blockedId) : sameId(row.blockerId, filter.blockerId));
      return { async toArray() { return rows; } };
    },
  };
  const friendshipRows = {
    ...generic,
    find(filter) {
      const rows = friendships.filter((row) => filter.pairKey.$in.includes(row.pairKey));
      return { async toArray() { return rows; } };
    },
  };

  const originalConnect = MongoClient.prototype.connect;
  const originalDb = MongoClient.prototype.db;
  const originalStartSession = MongoClient.prototype.startSession;
  MongoClient.prototype.connect = async function () { return this; };
  MongoClient.prototype.startSession = function () {
    return { async withTransaction(callback) { return callback(); }, async endSession() {} };
  };
  MongoClient.prototype.db = function () {
    return { collection(name) {
      if (name === "users") return users;
      if (name === "user_sessions") return sessions;
      if (name === "user_blocks") return userBlocks;
      if (name === "friendships") return friendshipRows;
      return generic;
    } };
  };

  let server;
  try {
    const { default: handler } = await import("../api/router.mjs");
    server = createServer((req, res) => handler(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const cookie = "jacer_session=test-session";
    const search = (query, headers = { cookie }) => fetch(`${origin}/api/router?_route=players/search&q=${encodeURIComponent(query)}`, { headers });

    assert.equal((await search("alpha", {})).status, 401, "searching requires a signed-in player");
    assert.equal((await search("a")).status, 400, "one character is too short");
    assert.equal((await search("al.*")).status, 400, "only letters, numbers, and underscores can be searched");

    const response = await search("ALPHA");
    assert.equal(response.status, 200);
    const { players } = await response.json();
    assert.deepEqual(
      players.map((player) => [player.username, player.relation, player.canRequest]),
      [
        ["Alpha_Five", "blocked", true],
        ["Alpha_Four", "incoming", true],
        ["Alpha_One", "none", true],
        ["Alpha_Seven", "none", false],
        ["Alpha_Three", "outgoing", true],
        ["Alpha_Two", "friends", true],
      ],
      "excludes the viewer, banned players, and players who blocked the viewer",
    );
    assert.equal(players.find((player) => player.username === "Alpha_One").id, none._id.toHexString());
    assert.ok(players.every((player) => Object.keys(player).sort().join() === "canRequest,id,relation,role,username"), "search results expose only public fields");
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
    MongoClient.prototype.startSession = originalStartSession;
  }
});
