import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenOk } from "./token.js";

test("report token: right token passes, everything else fails", () => {
  assert.equal(tokenOk("s3cret-token", "s3cret-token"), true);
  for (const bad of ["s3cret-tokeN", "s3cret", "", undefined, ["s3cret-token"], "s3cret-token "]) {
    assert.equal(tokenOk("s3cret-token", bad as any), false, String(bad));
  }
});

test("no token configured = nothing is accepted as a token (local mode decides access elsewhere)", () => {
  assert.equal(tokenOk(undefined, "anything"), false);
  assert.equal(tokenOk("", ""), false);
});
