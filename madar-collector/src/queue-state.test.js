import test from "node:test";
import assert from "node:assert/strict";
import { buildFailedQueuePatch } from "./queue-state.js";

test("failed queue patch preserves the original message and sender fields", () => {
  const patch = buildFailedQueuePatch(
    "Worker rejected candidate: missing_request_signal",
    "2026-12-29T06:00:00.000Z"
  );

  assert.deepEqual(patch, {
    status: "failed",
    processed_at: "2026-12-29T06:00:00.000Z",
    last_error: "Worker rejected candidate: missing_request_signal"
  });
  assert.equal(Object.hasOwn(patch, "message_text"), false);
  assert.equal(Object.hasOwn(patch, "sender_username"), false);
});

test("failed queue patch bounds the stored error detail", () => {
  const patch = buildFailedQueuePatch("x".repeat(400), "2026-12-29T06:00:00.000Z");
  assert.equal(patch.last_error.length, 240);
});
