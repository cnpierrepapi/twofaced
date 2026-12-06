// The proof behind every number the keeper reports: the raw CoinGecko responses, what was asked, when, and the
// result, written as one JSON file. Its sha256 goes on the round (open_hash / lock_hash / close_hash) and into the
// 10-minute Solana memo; anyone can download the file, hash it, and recount the number from the responses in it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export interface Snapshot {
  market: string;
  step: "open" | "lock" | "close";
  /** which table and round, e.g. "slot 20 round 7" */
  table: string;
  /** ISO time the first request went out */
  takenAt: string;
  query: { path: string; params: Record<string, unknown>; window?: { start: string; end: string } };
  responses: any[];
  /** what the keeper reports from it (count, line inputs, champion, caps) */
  result: Record<string, unknown>;
}

export interface Sealed {
  bytes: Buffer;
  sha256: string;
  /** the 32 hash bytes, as the program takes them */
  hash: number[];
}

/** The exact bytes we publish, and their sha256. */
export function sealSnapshot(s: Snapshot): Sealed {
  const bytes = Buffer.from(JSON.stringify(s), "utf8");
  const digest = crypto.createHash("sha256").update(bytes).digest();
  return { bytes, sha256: digest.toString("hex"), hash: [...digest] };
}

/** Writes the sealed snapshot gzipped as <dir>/<market>/<sha256>.json.gz (the name is the proof). The hash is of the
 * JSON bytes inside: gunzip, then sha256. */
export function saveSnapshot(dir: string, s: Snapshot): Sealed & { file: string } {
  const sealed = sealSnapshot(s);
  const folder = path.join(dir, s.market);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${sealed.sha256}.json.gz`);
  fs.writeFileSync(file, zlib.gzipSync(sealed.bytes, { level: 9 }));
  return { ...sealed, file };
}

/** Reads a saved snapshot back and checks it against its name. */
export function loadSnapshot(file: string): { snapshot: Snapshot; sha256: string; ok: boolean } {
  const bytes = zlib.gunzipSync(fs.readFileSync(file));
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return { snapshot: JSON.parse(bytes.toString("utf8")), sha256, ok: path.basename(file) === `${sha256}.json.gz` };
}
