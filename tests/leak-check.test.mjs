import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "leak-"));
  await mkdir(path.join(dir, "scripts"), { recursive: true });
  await writeFile(path.join(dir, "sitemap.xml"), "<urlset></urlset>");
  await writeFile(path.join(dir, "llms.txt"), "ok");
  await writeFile(path.join(dir, "llms-full.txt"), "ok");
  const checker = await readFile(new URL("../scripts/check-paid-leaks.mjs", import.meta.url), "utf8");
  const fingerprints = await readFile(new URL("../scripts/paid-fingerprints.json", import.meta.url), "utf8");
  await writeFile(path.join(dir, "scripts/check-paid-leaks.mjs"), checker);
  await writeFile(path.join(dir, "scripts/paid-fingerprints.json"), fingerprints);
  return dir;
}

test("leak check fails when a premium file is planted in a public path", async () => {
  const dir = await fixture();
  await mkdir(path.join(dir, "guides/premium/what-is-a-cbom"), { recursive: true });
  await writeFile(path.join(dir, "guides/premium/what-is-a-cbom/index.html"), "<p>slot</p>");
  const result = spawnSync(process.execPath, ["scripts/check-paid-leaks.mjs"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /premium path is public/);
});

test("leak check fails when premium marker text is planted in an ordinary public file", async () => {
  const dir = await fixture();
  await mkdir(path.join(dir, "blog"), { recursive: true });
  await writeFile(
    path.join(dir, "blog/index.html"),
    "<p>PREMIUM_EDITION_PLACEHOLDER copied into a public article with an ordinary name.</p>",
  );
  const result = spawnSync(process.execPath, ["scripts/check-paid-leaks.mjs"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /premium marker/);
});
