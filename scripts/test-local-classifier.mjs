// Offline regression checks for the deterministic local classifier.
// Run from the repository root:
// node --experimental-default-type=module scripts/test-local-classifier.mjs
import { classifyCandidateLocal } from "../src/local-classifier.js";

const cases = [
  ["cross-city request", "السلام عليكم ابي سواق من الخبر ابراج الراجحي الى الدمام حي الزهور", true, "الخبر", "الدمام"],
  ["same-city colloquial lam", "ابي سواق من العزيزية للخبر", true, "الخبر", "الخبر"],
  ["two city names in long route", "اختاج سواق يوصلني من الشراع العزيزية الخبر الى مركز التدريب الظهران", true, "الخبر", "الظهران"],
  ["monthly route", "محتاج سواق شهري في الدمام من الشعلة الى الراكة من الاحد للخميس", true, "الدمام", "الدمام"],
  ["monthly home-work form", "نموذج طلب توصيل شهري مكان المنزل العروبة مكان الدوام الشاطئ موعد الذهاب 6:30 الدمام", true, "الدمام", "الدمام"],
  ["school request", "بغيت سائقة توصل بنتي من حي هجر الى حي الشعلة ابتدائية 22 الدمام", true, "الدمام", "الدمام"],
  ["Arabic digit driver offer", "متوفر ٣ مقاعد من العزيزية إلى ثانوية ابن المبارك", false],
  ["driver availability", "متواجد بالدمام ضاحية الملك فهد ويتوجه الجبيل بعد نص ساعة", false],
  ["property advertisement", "شقة للايجار في حي الشراع ثلاث غرف وصالة", false],
  ["route with no supported city", "ابي سواق من حي الشراع الى حي الشعلة", false],
  ["incomplete one-way request", "ادور سايق يوديني التميمي جنب النخيل مول الدمام الساعة 4:40 الصباح شهري روحه فقط", false]
];

let passed = 0;
const failures = [];
for (const [name, message, expected, fromCity, toCity] of cases) {
  const result = classifyCandidateLocal(message);
  const actual = result.is_clear_customer_request === true;
  const ok = actual === expected &&
    (!expected || (result.from_city === fromCity && result.to_city === toCity));
  if (ok) passed += 1;
  else failures.push({ name, expected, actual, from_city: result.from_city, to_city: result.to_city });
}
console.log(JSON.stringify({ passed, total: cases.length, failures }, null, 2));
if (failures.length) process.exitCode = 1;
