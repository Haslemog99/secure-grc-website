import { MongoMemoryServer } from "mongodb-memory-server";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { closeMongo, getStore, setMongoForTests, setStoreForTests } from "../lib/paywall/store.js";

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  setStoreForTests(null);
  setMongoForTests(mongod.getUri(), "paywall_test");
});

after(async () => {
  await closeMongo();
  setMongoForTests(null, null);
  if (mongod) await mongod.stop();
});

test("two buyers can each store a restore pointer", async () => {
  const store = getStore();
  await store.ping();
  assert.equal(await store.setNx("magic-email:aaa", "hash-a", 900), true);
  assert.equal(await store.setNx("magic-email:bbb", "hash-b", 900), true);
  assert.equal(await store.get("magic-email:aaa"), "hash-a");
  assert.equal(await store.get("magic-email:bbb"), "hash-b");
});

test("concurrent redemption insert allows only one winner", async () => {
  const store = getStore();
  await store.ping();
  const results = await Promise.all([
    store.setNx("redeem:cs_test_concurrent", JSON.stringify({ eid: "1" }), 60),
    store.setNx("redeem:cs_test_concurrent", JSON.stringify({ eid: "2" }), 60),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
});

test("getdel rejects an expired magic link", async () => {
  const store = getStore();
  await store.ping();
  await store.setNx("magic:expired", JSON.stringify({ sid: "cs_test" }), 1);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(await store.getdel("magic:expired"), null);
});

test("concurrent setNx on an expired key allows only one winner", async () => {
  const store = getStore();
  await store.ping();
  assert.equal(await store.setNx("kv-expire", "old", 1), true);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const results = await Promise.all([
    store.setNx("kv-expire", "one", 60),
    store.setNx("kv-expire", "two", 60),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
});

test("webhook complete and release require the claim token", async () => {
  const store = getStore();
  await store.ping();
  const claim = await store.claimEvent("evt_token", 60);
  assert.equal(claim.status, "claimed");
  assert.equal(await store.completeEvent("evt_token", "wrong-token"), false);
  await store.releaseEvent("evt_token", "wrong-token");
  const busy = await store.claimEvent("evt_token", 60);
  assert.equal(busy.status, "busy");
  assert.equal(await store.completeEvent("evt_token", claim.token), true);
  const done = await store.claimEvent("evt_token", 60);
  assert.equal(done.status, "done");
});
