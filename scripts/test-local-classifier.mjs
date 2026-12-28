// Offline regression checks for the deterministic local classifier.
// Run from the repository root:
// node --experimental-default-type=module scripts/test-local-classifier.mjs
import { classifyCandidateLocal } from "../src/local-classifier.js";

// Keep this small fixture aligned with representative active-area mappings.
// Production uses the full active areas list from Supabase.
const knownAreas = [
  { name: "العزيزية", city: "الخبر" }
];

const cases = [
  ["cross-city request", "السلام عليكم ابي سواق من الخبر ابراج الراجحي الى الدمام حي الزهور", true, "الخبر", "الدمام"],
  ["same-city colloquial lam", "ابي سواق من العزيزية للخبر", true, "الخبر", "الخبر"],
  ["two city names in long route", "اختاج سواق يوصلني من الشراع العزيزية الخبر الى مركز التدريب الظهران", true, "الخبر", "الظهران"],
  ["monthly route with city context", "محتاج سواق شهري في الدمام من الشعلة الى الراكة من الاحد للخميس", true, "الدمام", "الدمام"],
  ["monthly home-work form with city context", "نموذج طلب توصيل شهري مكان المنزل العروبة مكان الدوام الشاطئ موعد الذهاب 6:30 الدمام", true, "الدمام", "الدمام"],
  ["school request with city context", "بغيت سائقه توصل بنتي بس ترجعها من حي هجر الي حي الشعله ابتدائية 22 الدمام", true, "الدمام", "الدمام"],
  ["Arabic digit driver offer", "متوفر ٣ مقاعد من العزيزية إلى ثانوية ابن المبارك", false],
  ["driver availability", "متواجد بالدمام ضاحية الملك فهد ويتوجه الجبيل بعد نص ساعة", false],
  ["property advertisement", "شقة للايجار في حي الشراع ثلاث غرف وصالة", false],
  ["unknown neighborhoods remain eligible for all-areas captains", "ابي سواق من حي الشراع الى حي الشعلة", true, null, null],
  ["destination-only monthly request", "ادور سايق يوديني التميمي جنب النخيل مول الدمام الساعة 4:40 الصباح شهري روحه فقط", true, "الدمام", null]
];

let passed = 0;
const failures = [];
for (const [name, message, expected, fromCity, toCity] of cases) {
  const result = classifyCandidateLocal(message, null, knownAreas);
  const actual = result.is_clear_customer_request === true;
  const ok = actual === expected &&
    (!expected || (result.from_city === fromCity && result.to_city === toCity));
  if (ok) passed += 1;
  else failures.push({
    name, expected, actual,
    expected_from_city: fromCity, actual_from_city: result.from_city,
    expected_to_city: toCity, actual_to_city: result.to_city,
    from_area: result.from_area, to_area: result.to_area
  });
}
console.log(JSON.stringify({ passed, total: cases.length, failures }, null, 2));
if (failures.length) process.exitCode = 1;
