// The public proof files and the live view (PLAN 14c): /proof/<market>/<sha256>.json.gz serves only sealed snapshots
// (no other file can be reached through the URL), and the rolling births count reads a few pages a minute.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { saveSnapshot } from "../cg/snapshot.js";
import type { PageFetcher } from "../cg/census.js";
import { RollingBirths, proofFile } from "./live.js";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const fx = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(HERE, "..", "cg", "fixtures", "census-2026-12-06.json.gz"))).toString("utf8"));
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

test("proof files: only <market or batch>/<64 hex>.json.gz that exists; nothing else is reachable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proof-"));
  const s = saveSnapshot(dir, { market: "crown", step: "lock", table: "t", takenAt: "x", query: { path: "/p", params: {} }, responses: [], result: {} });
  assert.equal(proofFile(dir, `/proof/crown/${s.sha256}.json.gz`), s.file);
  fs.writeFileSync(path.join(dir, "secret.txt"), "no");
  for (const bad of [
    `/proof/crown/${s.sha256.toUpperCase()}.json.gz`, `/proof/crown/${s.sha256}.json`, `/proof/race/${s.sha256}.json.gz`,
    `/proof/nope/${s.sha256}.json.gz`, "/proof/../secret.txt", `/proof/crown/../../secret.txt`, `/proof/crown/${"0".repeat(64)}.json.gz`,
    `/proof/crown/${s.sha256}.json.gz/extra`, "/proof/crown/", `/proof//${s.sha256}.json.gz`,
  ]) assert.equal(proofFile(dir, bad), null, bad);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("rolling births: the first poll reads back far enough, later polls only the newest pages, counts match a census", async () => {
  const asked: number[] = [];
  const fetchPage: PageFetcher = async (n) => { asked.push(n); return fx.pages[n - 1] ?? { data: [] }; };
  const T0 = sec(fx.T0), T1 = sec(fx.T1);
  const r = new RollingBirths(fetchPage, 2 * 3600);
  await r.poll(T1);
  assert.equal(r.count(T0, T1), 1812);
  const first = asked.length;
  asked.length = 0;
  await r.poll(T1 + 60);
  assert.ok(asked.length <= 6, `a later poll read ${asked.length} pages`); // one batch reaches back past the newest pool
  assert.equal(r.count(T0, T1), 1812, "nothing counted twice");
  assert.ok(first > 50);
  // pools older than what it keeps are forgotten
  r.prune(T1 + 2 * 3600);
  assert.equal(r.count(0, T1 + 9999), r.size());
});
