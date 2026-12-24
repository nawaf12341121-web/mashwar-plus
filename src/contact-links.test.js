import test from "node:test";
import assert from "node:assert/strict";
import { buildContactUrl, getContactButton, cleanOutgoingTripText } from "./contact-links.js";

test("prefers a public Telegram username", () => {
  assert.equal(buildContactUrl({ username: "captain_user", phone: "966512345678", userId: "123456789" }), "https://t.me/captain_user");
});

test("prefers Telegram user ID over WhatsApp when username is unavailable", () => {
  assert.equal(buildContactUrl({ phone: "966512345678", userId: "123456789" }), "tg://user?id=123456789");
});

test("uses WhatsApp only when Telegram username and user ID are unavailable", () => {
  assert.equal(buildContactUrl({ phone: "966512345678" }), "https://wa.me/966512345678");
});

test("falls back to Telegram user ID when phone is absent", () => {
  assert.equal(buildContactUrl({ userId: "123456789" }), "tg://user?id=123456789");
});

test("rejects invalid user IDs", () => {
  assert.equal(buildContactUrl({ userId: "12x45" }), null);
});

test("creates a Telegram button for a user-ID link", () => {
  assert.deepEqual(getContactButton("tg://user?id=123456789"), {
    text: "تواصل مع صاحب الطلب",
    url: "tg://user?id=123456789"
  });
});

test("keeps username and WhatsApp buttons", () => {
  assert.equal(getContactButton("https://t.me/captain_user").text, "تواصل مع صاحب الطلب");
  assert.equal(getContactButton("https://wa.me/966512345678").text, "تواصل عبر واتساب");
});

test("removes the unwanted note but preserves the request", () => {
  const input = "طلب توصيل شهري\nالخبر - الثقبة\n\nتنبيه: وسيلة التواصل غير موجودة في الإعلان؛ تفاصيل التواصل يحددها الكابتن عند توفرها.";
  assert.equal(cleanOutgoingTripText(input), "طلب توصيل شهري\nالخبر - الثقبة");
});

test("removes the unwanted note with literal backslash-n separators", () => {
  const input = "طلب توصيل شهري\\n\\nتنبيه: وسيلة التواصل غير موجودة في الإعلان؛ تفاصيل التواصل يحددها الكابتن عند توفرها.";
  assert.equal(cleanOutgoingTripText(input), "طلب توصيل شهري");
});
