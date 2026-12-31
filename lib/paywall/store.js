import { MongoClient } from "mongodb";
import { redemptionTtlSeconds } from "./config.js";

let injected = null;
let clientPromise = null;
let indexesReady = false;

export function setStoreForTests(store) {
  injected = store;
}

export function createMemoryStore() {
  const data = new Map();
  const expiry = new Map();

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
      if (!expiry.has(key) && ttlSeconds) expiry.set(key, Date.now() + ttlSeconds * 1000);
      return next;
    },
    async ping() {
      return true;
    },
  };
}

async function getClient() {
  if (!process.env.MONGODB_URI) {
    const err = new Error("store_unconfigured");
    err.code = "store_unconfigured";
    throw err;
  }
  if (!clientPromise) {
    const client = new MongoClient(process.env.MONGODB_URI);
    clientPromise = client.connect();
  }
  return clientPromise;
}

async function db() {
  const client = await getClient();
  return client.db(process.env.MONGODB_DB || "securegrc_paywall");
}

async function ensureIndexes(database) {
  if (indexesReady) return;
  await database.collection("redemptions").createIndex({ sessionId: 1 }, { unique: true });
  await database.collection("redemptions").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("magic_links").createIndex({ tokenHash: 1 }, { unique: true });
  await database.collection("magic_links").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("buyers").createIndex({ emailHash: 1 });
  await database.collection("buyers").createIndex({ sessionId: 1 }, { unique: true });
  await database.collection("buyers").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("rate_limits").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("webhook_events").createIndex({ eventId: 1 }, { unique: true });
  await database.collection("webhook_events").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
  await database.collection("revocations").createIndex({ sessionId: 1 }, { unique: true });
  indexesReady = true;
}

function collectionFor(key) {
  if (key.startsWith("redeem:")) return ["redemptions", "sessionId", key.slice(7)];
  if (key.startsWith("magic:")) return ["magic_links", "tokenHash", key.slice(6)];
  if (key.startsWith("magic-email:")) return ["magic_links", "emailHash", key.slice(12)];
  if (key.startsWith("rl:")) return ["rate_limits", "key", key];
  if (key.startsWith("evt:")) return ["webhook_events", "eventId", key.slice(4)];
  if (key.startsWith("revoke:")) return ["revocations", "sessionId", key.slice(7)];
  return ["kv", "key", key];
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
      const expireAt = ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : undefined;
      try {
        await database.collection(name).insertOne({
          [field]: id,
          value,
          expireAt,
          createdAt: new Date(),
        });
        return true;
      } catch (err) {
        if (err && err.code === 11000) return false;
        throw err;
      }
    },
    async get(key) {
      const database = await db();
      const [name, field, id] = collectionFor(key);
      const doc = await database.collection(name).findOne({ [field]: id });
      if (!doc) return null;
      if (doc.expireAt && doc.expireAt <= new Date()) return null;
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
      const value = doc && (doc.value ?? doc);
      if (!value) return null;
      if (value.expireAt && value.expireAt <= new Date()) return null;
      return value.value ?? value;
    },
    async incrExpire(key, ttlSeconds) {
      const database = await db();
      await ensureIndexes(database);
      const expireAt = new Date(Date.now() + ttlSeconds * 1000);
      const result = await database.collection("rate_limits").findOneAndUpdate(
        { key },
        { $inc: { count: 1 }, $setOnInsert: { expireAt, createdAt: new Date() } },
        { upsert: true, returnDocument: "after" },
      );
      return result.count;
    },
  };
}

export async function recordBuyer(store, { email, emailHash, sessionId }) {
  if (injected) {
    await store.setNx(`buyer:${sessionId}`, JSON.stringify({ emailHash, sessionId }), redemptionTtlSeconds());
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
      createdAt: new Date(),
      expireAt,
    });
  } catch (err) {
    if (!err || err.code !== 11000) throw err;
  }
}

export async function rateLimit(store, key, limit, windowSeconds) {
  const count = await store.incrExpire(key, windowSeconds);
  return count <= limit;
}
