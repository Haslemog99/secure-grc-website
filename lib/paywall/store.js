import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { redemptionTtlSeconds } from "./config.js";

let injected = null;
let clientPromise = null;
let indexesReady = false;
let mongoOverride = null;

export function setStoreForTests(store) {
  injected = store;
}

export async function closeMongo() {
  if (!clientPromise) return;
  const client = await clientPromise;
  await client.close();
  clientPromise = null;
  indexesReady = false;
}

export function setMongoForTests(uri, dbName) {
  mongoOverride = uri ? { uri, dbName } : null;
  clientPromise = null;
  indexesReady = false;
}

export function createMemoryStore() {
  const data = new Map();
  const expiry = new Map();
  const events = new Map();

  function alive(key) {
    const exp = expiry.get(key);
    if (exp && exp <= Date.now()) {
      data.delete(key);
      expiry.delete(key);
      return false;
    }
    return data.has(key);
  }

  return {
    async setNx(key, value, ttlSeconds) {
      if (alive(key)) return false;
      data.set(key, value);
      if (ttlSeconds) expiry.set(key, Date.now() + ttlSeconds * 1000);
      return true;
    },
    async set(key, value, ttlSeconds) {
      data.set(key, value);
      if (ttlSeconds) expiry.set(key, Date.now() + ttlSeconds * 1000);
      else expiry.delete(key);
    },
    async get(key) {
      return alive(key) ? data.get(key) : null;
    },
    async del(key) {
      data.delete(key);
      expiry.delete(key);
    },
    async getdel(key) {
      if (!alive(key)) return null;
      const value = data.get(key);
      data.delete(key);
      expiry.delete(key);
      return value;
    },
    async incrExpire(key, ttlSeconds) {
      const current = alive(key) ? Number(data.get(key) || 0) : 0;
      const next = current + 1;
      data.set(key, String(next));
      if (ttlSeconds) expiry.set(key, Date.now() + ttlSeconds * 1000);
      return next;
    },
    async claimEvent(eventId, leaseSeconds) {
      const current = events.get(eventId);
      const now = Date.now();
      if (current?.status === "done") return { status: "done" };
      if (current?.status === "processing" && current.leaseUntil > now) return { status: "busy" };
      const token = randomBytes(16).toString("hex");
      events.set(eventId, { status: "processing", leaseUntil: now + leaseSeconds * 1000, token });
      return { status: "claimed", token };
    },
    async completeEvent(eventId, token) {
      const current = events.get(eventId);
      if (!current || current.token !== token) return false;
      events.set(eventId, { status: "done", leaseUntil: Date.now() + 30 * 24 * 3600 * 1000, token });
      return true;
    },
    async releaseEvent(eventId, token) {
      const current = events.get(eventId);
      if (current?.status === "processing" && current.token === token) events.delete(eventId);
    },
    async ping() {
      return true;
    },
  };
}

async function getClient() {
  const uri = mongoOverride?.uri || process.env.MONGODB_URI;
  if (!uri) {
    const err = new Error("store_unconfigured");
    err.code = "store_unconfigured";
    throw err;
  }
  if (!clientPromise) {
    const client = new MongoClient(uri);
    clientPromise = client.connect();
  }
  return clientPromise;
}

async function db() {
  const client = await getClient();
  return client.db(mongoOverride?.dbName || process.env.MONGODB_DB || "securegrc_paywall");
}

async function ensureIndexes(database) {
  if (indexesReady) return;
  await database.collection("redemptions").createIndex({ sessionId: 1 }, { unique: true });
  await database.collection("redemptions").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("magic_links").createIndex({ tokenHash: 1 }, { unique: true });
  await database.collection("magic_links").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("magic_link_pointers").createIndex({ emailHash: 1 }, { unique: true });
  await database.collection("magic_link_pointers").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("buyers").createIndex({ emailHash: 1 });
  await database.collection("buyers").createIndex({ sessionId: 1 }, { unique: true });
  await database.collection("buyers").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("rate_limits").createIndex({ key: 1 }, { unique: true });
  await database.collection("rate_limits").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("webhook_events").createIndex({ eventId: 1 }, { unique: true });
  await database.collection("webhook_events").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("revocations").createIndex({ sessionId: 1 }, { unique: true });
  await database.collection("revocations").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("kv").createIndex({ key: 1 }, { unique: true });
  await database.collection("kv").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  indexesReady = true;
}

function collectionFor(key) {
  if (key.startsWith("redeem:")) return ["redemptions", "sessionId", key.slice(7)];
  if (key.startsWith("magic:")) return ["magic_links", "tokenHash", key.slice(6)];
  if (key.startsWith("magic-email:")) return ["magic_link_pointers", "emailHash", key.slice(12)];
  if (key.startsWith("rl:")) return ["rate_limits", "key", key];
  if (key.startsWith("evt:")) return ["webhook_events", "eventId", key.slice(4)];
  if (key.startsWith("revoke:")) return ["revocations", "sessionId", key.slice(7)];
  return ["kv", "key", key];
}

function notExpired(doc) {
  return !doc?.expireAt || doc.expireAt > new Date();
}

export function getStore() {
  if (injected) return injected;
  return {
    async ping() {
      const database = await db();
      await database.command({ ping: 1 });
      await ensureIndexes(database);
      return true;
    },
    async setNx(key, value, ttlSeconds) {
      const database = await db();
      await ensureIndexes(database);
      const [name, field, id] = collectionFor(key);
      const now = new Date();
      const expireAt = ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : undefined;
      try {
        const result = await database.collection(name).findOneAndUpdate(
          {
            [field]: id,
            $or: [{ expireAt: { $lte: now } }, { expireAt: null }, { expireAt: { $exists: false } }],
          },
          {
            $set: { [field]: id, value, expireAt, createdAt: now },
          },
          { upsert: true, returnDocument: "after" },
        );
        return Boolean(result);
      } catch (err) {
        if (err && err.code === 11000) return false;
        throw err;
      }
    },
    async set(key, value, ttlSeconds) {
      const database = await db();
      await ensureIndexes(database);
      const [name, field, id] = collectionFor(key);
      const expireAt = ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : undefined;
      await database.collection(name).updateOne(
        { [field]: id },
        { $set: { [field]: id, value, expireAt, createdAt: new Date() } },
        { upsert: true },
      );
    },
    async get(key) {
      const database = await db();
      const [name, field, id] = collectionFor(key);
      const doc = await database.collection(name).findOne({ [field]: id });
      if (!doc || !notExpired(doc)) return null;
      return doc.value ?? "1";
    },
    async del(key) {
      const database = await db();
      const [name, field, id] = collectionFor(key);
      await database.collection(name).deleteMany({ [field]: id });
    },
    async getdel(key) {
      const database = await db();
      const [name, field, id] = collectionFor(key);
      const doc = await database.collection(name).findOneAndDelete({ [field]: id });
      if (!doc || !notExpired(doc)) return null;
      return doc.value ?? null;
    },
    async incrExpire(key, ttlSeconds) {
      const database = await db();
      await ensureIndexes(database);
      const expireAt = new Date(Date.now() + ttlSeconds * 1000);
      const result = await database.collection("rate_limits").findOneAndUpdate(
        { key },
        {
          $inc: { count: 1 },
          $setOnInsert: { createdAt: new Date() },
          $set: { expireAt },
        },
        { upsert: true, returnDocument: "after" },
      );
      return result.count;
    },
    async claimEvent(eventId, leaseSeconds) {
      const database = await db();
      await ensureIndexes(database);
      const now = new Date();
      const leaseUntil = new Date(Date.now() + leaseSeconds * 1000);
      const expireAt = new Date(Date.now() + 30 * 24 * 3600 * 1000);
      const token = randomBytes(16).toString("hex");
      try {
        await database.collection("webhook_events").insertOne({
          eventId,
          status: "processing",
          claimToken: token,
          leaseUntil,
          expireAt,
          createdAt: now,
        });
        return { status: "claimed", token };
      } catch (err) {
        if (!err || err.code !== 11000) throw err;
      }
      const existing = await database.collection("webhook_events").findOne({ eventId });
      if (existing?.status === "done") return { status: "done" };
      const taken = await database.collection("webhook_events").findOneAndUpdate(
        { eventId, status: "processing", leaseUntil: { $lte: now } },
        { $set: { leaseUntil, status: "processing", claimToken: token } },
        { returnDocument: "after" },
      );
      return taken ? { status: "claimed", token } : { status: "busy" };
    },
    async completeEvent(eventId, token) {
      const database = await db();
      const result = await database.collection("webhook_events").updateOne(
        { eventId, claimToken: token, status: "processing" },
        { $set: { status: "done", expireAt: new Date(Date.now() + 30 * 24 * 3600 * 1000) } },
      );
      return result.modifiedCount === 1;
    },
    async releaseEvent(eventId, token) {
      const database = await db();
      await database.collection("webhook_events").deleteOne({
        eventId,
        claimToken: token,
        status: "processing",
      });
    },
  };
}

export async function recordBuyer(store, { email, emailHash, sessionId, consent }) {
  if (injected) {
    await store.setNx(
      `buyer:${sessionId}`,
      JSON.stringify({ emailHash, sessionId, consent }),
      redemptionTtlSeconds(),
    );
    return;
  }
  const database = await db();
  await ensureIndexes(database);
  const expireAt = new Date(Date.now() + redemptionTtlSeconds() * 1000);
  try {
    await database.collection("buyers").insertOne({
      email,
      emailHash,
      sessionId,
      consent,
      createdAt: new Date(),
      expireAt,
    });
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
  }
}

export async function rateLimit(store, key, limit, windowSeconds) {
  const windowId = Math.floor(Date.now() / (windowSeconds * 1000));
  const count = await store.incrExpire(`${key}:${windowId}`, windowSeconds);
  return count <= limit;
}
