import test from "node:test";
import assert from "node:assert/strict";
import { exactMessageDigest, reserveExactMessage, releaseExactMessage } from "./message-dedup.js";

function createFakeSupabase() {
  const rows = new Map();
  return {
    rows,
    async call(path, options = {}) {
      if (path === "rpc/reserve_madar_message_dedup") {
        const { p_body_sha256: hash } = JSON.parse(options.body);
        const existing = rows.get(hash);
        const now = Date.now();
        if (existing && now - existing.createdAt < 5 * 60_000) {
          return [{ accepted: false, reserved_at: null }];
        }
        rows.set(hash, { createdAt: now });
        return [{ accepted: true, reserved_at: new Date(now).toISOString() }];
      }
      if (path.startsWith("madar_message_dedup?") && options.method === "DELETE") {
        const params = new URLSearchParams(path.split("?")[1]);
        const hash = params.get("body_sha256")?.replace(/^eq\./, "");
        const createdAt = params.get("created_at")?.replace(/^eq\./, "");
        if (hash && createdAt) {
          const existing = rows.get(hash);
          if (existing && new Date(existing.createdAt).toISOString() === createdAt) rows.delete(hash);
        }
        return null;
      }
      throw new Error("Unexpected Supabase request: " + path);
    }
  };
}

test("exact text is reserved once during the five-minute window", async () => {
  const db = createFakeSupabase();
  const first = await reserveExactMessage(db.call.bind(db), "مطلوب توصيل من الخبر إلى الدمام");
  const second = await reserveExactMessage(db.call.bind(db), "مطلوب توصيل من الخبر إلى الدمام");
  assert.equal(first.accepted, true);
  assert.equal(second.accepted, false);
});

test("a one-character difference is a separate message", async () => {
  assert.notEqual(exactMessageDigest("أحتاج توصيل اليوم"), exactMessageDigest("أحتاج توصيل غداً"));
  const db = createFakeSupabase();
  assert.equal((await reserveExactMessage(db.call.bind(db), "أحتاج توصيل اليوم")).accepted, true);
  assert.equal((await reserveExactMessage(db.call.bind(db), "أحتاج توصيل غداً")).accepted, true);
});

test("a failed queue insert can release only its own reservation", async () => {
  const db = createFakeSupabase();
  const reservation = await reserveExactMessage(db.call.bind(db), "طلب اختبار");
  assert.equal(reservation.accepted, true);
  await releaseExactMessage(db.call.bind(db), reservation);
  assert.equal((await reserveExactMessage(db.call.bind(db), "طلب اختبار")).accepted, true);
});

test("the same text can be accepted again after five minutes", async () => {
  const db = createFakeSupabase();
  const first = await reserveExactMessage(db.call.bind(db), "يتاح توصيل غداً");
  db.rows.set(first.bodyHash, { createdAt: Date.now() - 5 * 60_000 - 1 });
  const afterWindow = await reserveExactMessage(db.call.bind(db), "يتاح توصيل غداً");
  assert.equal(afterWindow.accepted, true);
});

test("simultaneous identical messages produce one reservation", async () => {
  const db = createFakeSupabase();
  const results = await Promise.all([
    reserveExactMessage(db.call.bind(db), "طلب متكرر بالتزامن"),
    reserveExactMessage(db.call.bind(db), "طلب متكرر بالتزامن"),
    reserveExactMessage(db.call.bind(db), "طلب متكرر بالتزامن")
  ]);
  assert.equal(results.filter(result => result.accepted).length, 1);
});
