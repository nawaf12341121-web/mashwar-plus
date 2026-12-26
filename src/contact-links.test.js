import test from "node:test";
import assert from "node:assert/strict";
import { buildContactUrl, getContactButton, cleanOutgoingTripText } from "./contact-links.js";

test("prefers a public Telegram username", () => {
  assert.equal(buildContactUrl({ username: "captain_user", phone: "966512345678", userId: "123456789" }), "https://t.me/captain_user");
});

test("uses WhatsApp when username is unavailable, even if a numeric Telegram ID exists", () => {
  assert.equal(buildContactUrl({ phone: "966512345678", userId: "123456789" }), "https://wa.me/966512345678");
});

test("uses WhatsApp only when Telegram username and user ID are unavailable", () => {
  assert.equal(buildContactUrl({ phone: "966512345678" }), "https://wa.me/966512345678");
});

test("uses Telegram profile fallback when only a valid numeric user ID is available", () => {
  assert.equal(buildContactUrl({ userId: "8996874271" }), "tg://user?id=8996874271");
  assert.equal(getContactButton("tg://user?id=8996874271").text, "عرض حساب صاحب المشوار");
});

test("rejects invalid user IDs", () => {
  assert.equal(buildContactUrl({ userId: "12x45" }), null);
  assert.equal(buildContactUrl({ userId: "123" }), null);
});

test("keeps username and WhatsApp buttons", () => {
  assert.equal(getContactButton("https://t.me/captain_user").text, "محادثة مباشرة");
  assert.equal(getContactButton("https://wa.me/966512345678").text, "محادثة مباشرة عبر واتساب");
});

test("removes the unwanted note but preserves the request", () => {
  const input = "طلب توصيل شهري\nالخبر - الثقبة\n\nتنبيه: وسيلة التواصل غير موجودة في الإعلان؛ تفاصيل التواصل يحددها الكابتن عند توفرها.";
  assert.equal(cleanOutgoingTripText(input), "طلب توصيل شهري\nالخبر - الثقبة");
});

test("removes the unwanted note with literal backslash-n separators", () => {
  const input = "طلب توصيل شهري\\n\\nتنبيه: وسيلة التواصل غير موجودة في الإعلان؛ تفاصيل التواصل يحددها الكابتن عند توفرها.";
  assert.equal(cleanOutgoingTripText(input), "طلب توصيل شهري");
});


import { inspectForwardedMessage } from "./contact-links.js";

test("inspects a forwarded user and creates a direct Telegram link only for a public username", () => {
  const result = inspectForwardedMessage({
    forward_origin: {
      type: "user",
      sender_user: { id: 123456789, first_name: "عميل", username: "customer_1" }
    },
    text: "احتاج مشوار من الخبر إلى الدمام"
  });
  assert.equal(result.originType, "user");
  assert.equal(result.senderName, "عميل");
  assert.equal(result.hasSenderUserId, true);
  assert.equal(result.contactUrl, "https://t.me/customer_1");
});

test("does not invent direct contact for a hidden forwarded user", () => {
  const result = inspectForwardedMessage({
    forward_origin: { type: "hidden_user", sender_user_name: "عميل" },
    text: "احتاج مشوار"
  });
  assert.equal(result.originType, "hidden_user");
  assert.equal(result.senderName, "عميل");
  assert.equal(result.hasSenderUserId, false);
  assert.equal(result.contactUrl, null);
});

test("uses WhatsApp only when the forwarded message explicitly contains a mobile number", () => {
  const result = inspectForwardedMessage({
    forward_origin: { type: "user", sender_user: { id: 123456789, first_name: "عميل" } },
    text: "احتاج مشوار والتواصل 0551234567"
  });
  assert.equal(result.contactUrl, "https://wa.me/966551234567");
});

test("does not create a direct-contact link for a forwarded channel post", () => {
  const result = inspectForwardedMessage({
    forward_origin: { type: "channel", chat: { title: "مجموعة" }, message_id: 42 },
    text: "احتاج مشوار"
  });
  assert.equal(result.originType, "channel");
  assert.equal(result.contactUrl, null);
});
