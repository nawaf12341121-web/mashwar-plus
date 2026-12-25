import test from "node:test";
import assert from "node:assert/strict";
import { classifyCandidateLocal } from "./local-classifier.js";

test("recognizes supported city names in a direct route", () => {
  const result = classifyCandidateLocal("احتاج مشوار من الخبر الى الدمام");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
  assert.equal(result.to_city, "الدمام");
});

test("recognizes a direct trip route with a time and no extra request wording", () => {
  const result = classifyCandidateLocal("مشوار من الدمام إلى الخبر الساعة 8 مساءً");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.is_driver_or_service_ad, false);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.to_city, "الخبر");
  assert.equal(result.to_area, "الخبر");
});

test("recognizes a request asking who knows a driver for a student", () => {
  const result = classifyCandidateLocal(
    "السلام وعليكم صباح الخير كرما الي منكم يعرف سواق ينقل طالبه ابتدائيه من حي طيبه الى حي المنار الدمام يعلمني الله يسعدكم"
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.is_driver_or_service_ad, false);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.to_city, "الدمام");
});

test("recognizes a direct intercity request with contact details at the end", () => {
  const result = classifyCandidateLocal(
    "مشوار من الدمام إلى الخبر، اليوم الساعة 5 مساءً، التواصل خاص."
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.is_driver_or_service_ad, false);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.to_city, "الخبر");
});

test("recognizes city aliases without the definite article", () => {
  const result = classifyCandidateLocal("احتاج مشوار من خبر الى دمام");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
  assert.equal(result.to_city, "الدمام");
});

test("recognizes a monthly request form with explicit home and work cities", () => {
  const result = classifyCandidateLocal(
    "نموذج طلب توصيل شهري مكان المنزل الخبر حي الثقبة مكان الدوام الدمام"
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
  assert.equal(result.to_city, "الدمام");
  assert.equal(result.trip_type, "monthly");
});

test("uses known area mapping to identify the origin city", () => {
  const result = classifyCandidateLocal(
    "احتاج توصيل من حي الثقبة الى الدوام",
    null,
    [{ name: "حي الثقبة", city: "الخبر" }]
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
});

test("continues to reject driver advertisements and identifies them as offers", () => {
  const result = classifyCandidateLocal("متوفر 4 مقاعد من الخبر الى الدمام للتواصل خاص");
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, true);
});

test("continues to reject unrelated advertisements", () => {
  const result = classifyCandidateLocal("للبيع سيارة مستعملة في الخبر");
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, false);
});

test("maps the saved Aziziyah neighborhood to Khobar", () => {
  const result = classifyCandidateLocal(
    "احتاج مشوار من العزيزية الى السويكت",
    null,
    [{ name: "العزيزية", city: "الخبر" }]
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
  assert.equal(result.from_city_source, "area");
});

test("keeps a stated but unlisted origin for all-areas delivery", () => {
  const result = classifyCandidateLocal(
    "احتاج مشوار من حي غير معروف الى السويكت"
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, null);
  assert.equal(result.from_area, "حي غير معروف");
});

test("uses a single city mentioned in the message as neighborhood context", () => {
  const result = classifyCandidateLocal(
    "بغيت سائقه توصل بنتي بس ترجعها من حي هجر الي حي الشعله ابتدائية 22 الدمام"
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.to_city, "الدمام");
  assert.equal(result.from_city_source, "message_context");
  assert.equal(result.to_city_source, "explicit");
});

test("uses city context for monthly neighborhood routes", () => {
  const result = classifyCandidateLocal(
    "محتاج سواق شهري في الدمام من الشعلة الى الراكة من الاحد للخميس"
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.to_city, "الدمام");
});

test("rejects a customer message with no stated origin", () => {
  const result = classifyCandidateLocal("احتاج سائق يوصلني للمدرسة");
  assert.equal(result.is_clear_customer_request, false);
});

test("rejects a driver availability advertisement and identifies it as an offer", () => {
  const result = classifyCandidateLocal("أنا سائق متاح للمشاوير من الخبر للدمام");
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, true);
});

test("does not reject a customer asking for a driver", () => {
  const result = classifyCandidateLocal("احتاج سائق من العزيزية الى الظهران", null, [
    { name: "العزيزية", city: "الخبر" }
  ]);
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
});
