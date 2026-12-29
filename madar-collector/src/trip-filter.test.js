import test from "node:test";
import assert from "node:assert/strict";
import { validateMessageForAI } from "./trip-filter.js";

const messagesThatMustReachAI = [
  "السلام عليكم ورحمة الله وبركاته",
  "محتاج أحد يساعدني بكرة",
  "متوفر سائق للتوصيل من الدمام للخبر",
  "مطلوب سائقة من سكان حي الشعلة لتوصيل طالب وطالبة",
  "سيارة للبيع بحالة ممتازة",
  "من عنده دينا؟",
  "أحتاج سباك يصلح تسريب المطبخ"
];

for (const message of messagesThatMustReachAI) {
  test("passes message to AI without semantic filtering: " + message.slice(0, 32), () => {
    assert.equal(validateMessageForAI(message).accepted, true);
  });
}

test("rejects empty text", () => {
  assert.equal(validateMessageForAI("   ").reason, "empty");
});

test("rejects text beyond the technical size limit", () => {
  assert.equal(validateMessageForAI("x".repeat(10_001)).reason, "too_long");
});

test("keeps the explicit فزعة exclusion", () => {
  assert.equal(validateMessageForAI("أحتاج مشوار فزعة من الدمام").reason, "excluded_fazaa");
});
