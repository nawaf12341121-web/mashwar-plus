import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRecentExactMessageTripsPath,
  findFirstExactMessageTrip,
  isDuplicateExactMessageTrip
} from "../src/message-dedupe.js";

test("the first exact-text trip is kept and a later copy is suppressed", () => {
  const rows = [
    { id: "second", created_at: "2026-12-30T10:02:00.000Z" },
    { id: "first", created_at: "2026-12-30T10:00:00.000Z" }
  ];
  assert.equal(isDuplicateExactMessageTrip("first", rows), false);
  assert.equal(isDuplicateExactMessageTrip("second", rows), true);
});

test("a single trip is never treated as a duplicate", () => {
  assert.equal(isDuplicateExactMessageTrip("only", [
    { id: "only", created_at: "2026-12-30T10:00:00.000Z" }
  ]), false);
});

test("empty or invalid query results fail open", () => {
  assert.equal(findFirstExactMessageTrip([]), null);
  assert.equal(isDuplicateExactMessageTrip("current", null), false);
});

test("the database lookup uses exact text without trimming or normalization", () => {
  const start = "2026-12-30T10:00:00.000Z";
  const exact = buildRecentExactMessageTripsPath("توصيل من الشرقية إلى البحرين", start);
  const changed = buildRecentExactMessageTripsPath("توصيل من الشرقية إلى البحرين ", start);
  assert.notEqual(exact, changed);
  assert.match(exact, /message_text=eq\./);
  assert.match(exact, /created_at=gte\./);
});
