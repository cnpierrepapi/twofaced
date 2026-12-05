import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time check of the report token (hashing first makes the lengths equal). */
export function tokenOk(expected: string | undefined, given: unknown): boolean {
  if (!expected || typeof given !== "string" || !given) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(given).digest();
  return timingSafeEqual(a, b);
}
