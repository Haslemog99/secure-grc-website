import { mkdtemp, writeFile, mkdir, cp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

test("leak check fails when a synthetic paid fingerprint is planted in a public file", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "leak-"));
  const sentence = "PREMIUM_EDITION_PLACEHOLDER";
  await mkdir(path.join(dir, "scripts"), { recursive: true });
  await writeFile(
    path.join(dir, "scripts/paid-fingerprints.json"),
    JSON.stringify({ version: 1, markers: [sentence] }),
  );
  await writeFile(path.join(dir, "sitemap.xml"), "<urlset></urlset>");
  await writeFile(path.join(dir, "llms.txt"), "ok");
  await writeFile(path.join(dir, "llms-full.txt"), "ok");
  await writeFile(path.join(dir, "index.html"), `<p>${sentence}</p>`);
  const checker = await readFile(new URL("../scripts/check-paid-leaks.mjs", import.meta.url), "utf8");
  await writeFile(path.join(dir, "scripts/check-paid-leaks.mjs"), checker);
  const result = spawnSync(process.execPath, ["scripts/check-paid-leaks.mjs"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /premium marker matched/);
});
