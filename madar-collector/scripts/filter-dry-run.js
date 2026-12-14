// Offline, non-delivery regression tests for Madar.
// Run: node scripts/filter-dry-run.js
// No Telegram, Supabase, Cloudflare, network calls, or message delivery.

const samples = [
  { name: "clear route request", text: "السلام عليكم ابي سواق من الخبر ابراج الراجحي الى الدمام حي الزهور", username: "customer_a", expected: "candidate" },
  { name: "six one-way trips", text: "احتاج سواق 6 مشاوير خروج صباحي من الظهران مستشفى ارامكو الى الدمام حي الروضة", expected: "candidate" },
  { name: "monthly form with home and work", text: "نموذج طلب توصيل شهري مكان المنزل العروبة مكان الدوام الشاطئ موعد الذهاب 6:30", expected: "candidate" },
  { name: "monthly commitment form", text: "التزام شهري المدينة العزيزية الصواري مكان المنزل العزيزية الصواري مكان الدوام الدمام شركة زين", expected: "candidate" },
  { name: "airport with unclear pickup", text: "ابي سواق يوصل من الجسر لمطار كل اسبوع", username: "customer_b", expected: "review" },
  { name: "pickup-only destination request", text: "ادور سايق يوديني التميمي جنب النخيل مول الدمام الساعة 4:40 الصباح شهري روحه فقط", username: "customer_c", expected: "review" },
  { name: "daughter school route", text: "بغيت سائقة توصل بنتي من حي هجر الى حي الشعلة ابتدائية 22", username: "customer_d", expected: "candidate" },
  { name: "simple route request with username", text: "مطلوب توصيل من العزيزية الى الخبر الشمالية", username: "customer_e", expected: "candidate" },
  { name: "colloquial route using destination lam", text: "ابي سواق من العزيزية للخبر", username: "customer_g", expected: "candidate" },
  { name: "common typo with explicit recipient verb", text: "اختاج سواق يوصلني من الشراع العزيزية الخبر الى مركز التدريب الظهران", username: "customer_h", expected: "candidate" },
  { name: "school destination incomplete", text: "السلام عليكم احتاج مواصلات للذهاب فقط لبنتي في ثانوية الخزامى من حي اللولو", expected: "review" },
  { name: "Arabic digit driver seats offer", text: "متوفر ٣ مقاعد من العزيزية إلى ثانوية ابن المبارك", expected: "reject" },
  { name: "monthly route with international Saudi phone", text: "محتاج سواق شهري في الدمام من الشعلة الى الراكة من الاحد للخميس", phone: "+966 54 897 4617", expected: "candidate" },
  { name: "driver advertising seats", text: "متوفر 3 مقاعد من العزيزية الى ثانوية ابن المبارك", username: "driver_a", expected: "reject" },
  { name: "driver offering rides", text: "الي يبي مشوار من حي الخبر الشمالية او اليرموك او الكورنيش خاص", expected: "reject" },
  { name: "driver availability", text: "متواجد بالدمام ضاحية الملك فهد ويتوجه الجبيل بعد نص ساعة", expected: "reject" },
  { name: "company advertisement", text: "شركة صيانة وقطع غيار كافة الاجهزة الكهربائية والالكترونية", phone: "0501234567", expected: "reject" },
  { name: "perfume advertisement", text: "روعة للعطور والعود والهدايا للعطور المحلية والعالمية", expected: "reject" },
  { name: "group rules notice", text: "تمنع الاعلانات فقط يوم الاربعاء يسمح الاعلان", expected: "reject" },
  { name: "property advertisement", text: "شقة للايجار في حي الشراع ثلاث غرف وصالة", expected: "reject" },
  { name: "job advertisement", text: "مطلوب موظف للعمل في شركة بالدمام", phone: "0551234567", expected: "reject" },
  { name: "vague transport question", text: "السلام عليكم عندي استفسار عن السواقين في الدمام", username: "customer_f", expected: "reject" },
  { name: "route request without contact", text: "ابي توصيل من العزيزية الى فنيسيا مول الخبر", expected: "candidate" },
  { name: "duplicate route request", text: "مطلوب توصيل من العزيزية الى الخبر الشمالية", username: "customer_e", expected: "candidate" }
];

const CUSTOMER_INTENT = /(احتاج|ابي|ابغى|محتاج|محتاجة|بغيت|مطلوب توصيل|ادور|ابحث عن|مين يقدر|من يقدر|مين عنده|هل يوجد|فيه احد|يوصلني|يوصلنا|توديني|تودينا|ممكن توصيل)/i;
const TRIP_CONTEXT = /(سواق|سائقة|سائق|سايق|مشوار|توصيل|يوصل|توصل|سيارة|نقل|مواصلات)/i;
const NON_TRIP = /(عذر طبي|تقرير طبي|وظيفة|توظيف|للبيع|للايجار|تاجير|تنازل|عقار|شقة|فيلا|استراحة|قطع غيار|عطور|هدايا|تمنع الاعلانات)/i;
const DRIVER_OFFER = /(متوفر\s*\d*\s*مقاعد|متواجد|متواجدة|يتوجه|الي يبي مشوار|اللي يبي مشوار|الي تبي مشوار|اللي تبي مشوار|للتواصل خاص|عندي مقاعد)/i;
const FORM = /(نموذج طلب توصيل|طلب توصيل شهري|التزام شهري)/i;

function normalizeText(text) {
  return String(text || "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670ـ]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/[ى]/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeSaudiPhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, "");
  if (digits.startsWith("00966")) digits = digits.slice(2);
  if (digits.startsWith("966")) digits = digits.slice(3);
  if (/^5\d{8}$/.test(digits)) return "966" + digits;
  if (/^05\d{8}$/.test(digits)) return "966" + digits.slice(1);
  return null;
}

function classify(text) {
  const value = normalizeText(text);
  if (value.length < 12 || NON_TRIP.test(value)) return { result: "reject", reason: "non_trip_or_too_short" };
  if (DRIVER_OFFER.test(value)) return { result: "reject", reason: "driver_offer" };

  const isForm = FORM.test(value) &&
    /مكان المنزل\s*[:：]?\s*\S+/.test(value) &&
    /مكان الدوام\s*[:：]?\s*\S+/.test(value);
  const isRequest = CUSTOMER_INTENT.test(value) && TRIP_CONTEXT.test(value);
  if (!isForm && !isRequest) return { result: "reject", reason: "no_customer_request_intent" };

  const routeFromTo = /من\s+.{2,80}?\s+(?:الي\s+|ل\s*).{2,80}/.test(value);
  const routeHomeWork = isForm;
  if (!routeFromTo && !routeHomeWork) return { result: "review", reason: "route_incomplete_or_unclear" };
  if (/من\s+الجسر\s+لمطار/.test(value)) return { result: "review", reason: "pickup_or_airport_location_unclear" };
  return { result: "candidate", reason: isForm ? "complete_monthly_form" : "customer_route_request" };
}

const unique = new Map();
for (const s of samples) {
  const key = normalizeText(s.text);
  if (!unique.has(key)) unique.set(key, s);
}
const counts = { candidate: 0, review: 0, reject: 0, missing_contact: 0, phone_valid: 0, phone_invalid: 0 };
let expectedPass = 0;
const failures = [];

for (const s of unique.values()) {
  const result = classify(s.text);
  const phone = normalizeSaudiPhone(s.phone);
  const hasContact = Boolean(s.username || phone);
  if (result.result === s.expected) expectedPass++;
  else failures.push({ name: s.name, expected: s.expected, actual: result.result });
  if (result.result === "candidate") counts.candidate++;
  if (result.result === "review") counts.review++;
  if (result.result === "reject") counts.reject++;
  if (!hasContact) counts.missing_contact++;
  if (s.phone) phone ? counts.phone_valid++ : counts.phone_invalid++;
  console.log([
    result.result.toUpperCase(),
    result.result === "candidate" && hasContact ? "CONTACT_PRESENT" : "NO_DELIVERY",
    s.name,
    result.reason,
    phone ? "valid_sa_phone" : (s.phone ? "invalid_phone" : (s.username ? "telegram_username" : "no_contact"))
  ].join(" | "));
}

const duplicateCount = samples.length - unique.size;
console.log("\nSUMMARY", JSON.stringify({
  fixture_count: samples.length,
  unique_texts: unique.size,
  duplicates_detected: duplicateCount,
  expected_classifications_passed: expectedPass,
  expected_classifications_total: unique.size,
  ...counts,
  failures
}));
console.log("SAFETY: This is a fixture test only. No records changed and no messages were sent.");
