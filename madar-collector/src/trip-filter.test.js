import test from "node:test";
import assert from "node:assert/strict";
import { classifyTripRequest } from "./trip-filter.js";

const positive = [
  "السلام عليكم عندي ثلاجة وغسالة أبي أحد ينقلها من شقة بالثقبة إلى بيت في العزيزية",
  "محتاج دينا تنقل غرفة نوم ومجلس من حي النور بالدمام إلى حي الراكة بالخبر",
  "أحتاج مندوب يستلم لي طلب من محل في الظهران ويوصله إلى بيتي في الدمام اليوم",
  "مطلوب سائقة من سكان حي الشعلة لتوصيل طالب وطالبة إلى مدارسهم",
  "ابي سواق شهري لدوامي من الخبر للدمام",
  "من فاضي يوصلني",
  "مطلوب سائق، ويفضل معه سيارة ورخصة وإقامة سارية",
  "أبي أنقل مكيف من بيتي إلى بيت ثاني"
];
for (const message of positive) {
  test("captures request: " + message.slice(0, 35), () => {
    assert.equal(classifyTripRequest(message).accepted, true);
  });
}

const negative = [
  "جاهز لتوصيل المشاوير من غرب الدمام",
  "طالع الجبيل العصر من الدمام واللي محتاج توصيل شي يكلمني",
  "سيارة للبيع بحالة ممتازة",
  "مطلوب موظف دوام كامل في شركة",
  "من يعرف محل رخيص يفصل مفتاح سيارة",
  "أنصحكم بمكتب توصيل يرسل سواقين محترمين",
  "أحتاج سباك يصلح تسريب المطبخ",
  "عندي مكيف أبي أنقله من غرفة لغرفة داخل البيت",
  "السلام عليكم ورحمة الله وبركاته"
];
for (const message of negative) {
  test("rejects unrelated/offer: " + message.slice(0, 35), () => {
    assert.equal(classifyTripRequest(message).accepted, false);
  });
}
