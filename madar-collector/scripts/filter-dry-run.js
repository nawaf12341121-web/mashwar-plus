// Offline, non-delivery dry-run for Madar's local trip filter.
// Run: node scripts/filter-dry-run.js
// This script does not call Telegram, Supabase, Cloudflare, or send messages.

const samples = [
  { name: "clear customer request", text: "السلام عليكم ابي سواق من الخبر ابراج الراجحي الى الدمام حي الزهور يوم الاحد", username: "customer1" },
  { name: "customer asks for driver", text: "احتاج سواق يوصلني من الشراع العزيزية الخبر الى مركز التدريب الظهران الساعة ٧ الصباح", phone: "0551234567" },
  { name: "six one-way trips", text: "احتاج سواق لـ 6 مشاوير فقط خروج صباحي من الظهران مستشفى ارامكو الى الدمام حي الروضة", username: "customer2" },
  { name: "monthly request template", text: "نموذج طلب توصيل شهري المدينة الدمام مكان المنزل العروبة مكان الدوام الشاطئ موعد الذهاب 6:30", phone: "0550000000" },
  { name: "monthly commitment form", text: "التزام شهري المدينة العزيزية الصواري مكان المنزل العزيزية مكان الدوام الدمام شركة زين موعد الذهاب شفتات", username: "customer3" },
  { name: "airport request", text: "ابي سواق يوصل من الجسر لمطار الدمام كل اسبوع", username: "customer4" },
  { name: "request missing pickup", text: "ادور سايق يوديني التميمي الي جنب النخيل مول الدمام الساعة ٤:٤٠ الصباح شهري روحه فقط", username: "customer5" },
  { name: "daughter school transport", text: "بغيت سائقة توصل بنتي بس ترجعها من حي هجر إلى حي الشعلة", username: "customer7" },
  { name: "simple route request", text: "مطلوب توصيل من العزيزية الى الخبر الشمالية", phone: "0551111111" },
  { name: "school transport request", text: "محتاج سواق شهري في الدمام من الشعلة إلى الراكة من الاحد للخميس", phone: "0548974617" },
  { name: "driver advertising seats", text: "متوفر ٣ مقاعد من العزيزية إلى ثانوية ابن المبارك بالتحلية", username: "driver1" },
  { name: "driver offering rides", text: "الي يبي مشوار من حي الخبر الشمالية او اليرموك او الكورنيش خاص", username: "driver2" },
  { name: "driver availability", text: "متواجد بالدمام ضاحية الملك فهد ويتوجه الجبيل بعد نص ساعة", username: "driver3" },
  { name: "company advertisement", text: "شركة كهرب للصيانة وقطع غيار كافة الأجهزة الكهربائية والإلكترونية ٣٥ فرع بالمملكة", phone: "0500000000" },
  { name: "perfume advertisement", text: "روعة للعطور والعود والهدايا للعطور المحلية والعالمية حي الصواري", phone: "0500606172" },
  { name: "group rules notice", text: "تمنع الاعلانات منعاً باتاً فقط يوم الأربعاء يسمح الإعلان", username: "admin1" },
  { name: "property advertisement", text: "شقة للإيجار في حي الشراع ثلاث غرف وصالة", phone: "0552222222" },
  { name: "job advertisement", text: "مطلوب موظف للعمل في شركة بالدمام", phone: "0553333333" },
  { name: "vague transport mention", text: "السلام عليكم عندي استفسار عن السواقين في الدمام", username: "customer6" },
  { name: "clear request but no contact", text: "ابي توصيل من العزيزية الى فنيسيا مول الخبر", username: "" }
];

const CUSTOMER_INTENT = /(احتاج|أحتاج|ابي|أبي|ابغى|أبغى|محتاج|محتاجة|بغيت|مطلوب|ادور|أدور|ابحث عن|أبحث عن|مين يقدر|من يقدر|مين عنده|هل يوجد|فيه احد|فيه أحد|يوصلني|يوصلنا|توديني|تودينا|ممكن توصيل)/i;
const TRIP_CONTEXT = /(سواق|سائقة|سائق|سايق|مشوار|توصيل|يوصل|توصل|سيارة|نقل|مواصلات)/i;
const CLEAR_NON_TRIP = /(عذر طبي|تقرير طبي|وظيفة|توظيف|للبيع|للإيجار|للايجار|تأجير|تنازل|عسل|مستودع|مستودعات|عقار|شقة|فيلا|استراحة|معلمة خصوصية|أبحاث علمية|قطع غيار|عطور|هدايا|تمنع الاعلانات)/i;
const SUPPLY_INTENT = /(متوفر|متواجدة|متواجد|الي يبي|اللي يبي|للتواصل خاص|يتوجه|عندي مقاعد|مقاعد متاحة)/i;
const REQUEST_FORM = /(نموذج طلب توصيل|طلب توصيل شهري|التزام شهري|مكان المنزل|مكان الدوام)/i;
const ROUTE = /(?:من|مكان المنزل)\s*.{2,90}\s*(?:إلى|الى|الي|\\s+ل\\s+|مكان الدوام)\s*.{2,90}/i;

function classify(text) {
  const value = String(text || "").replace(/[\u064B-\u065F\u0670]/g, "").replace(/\s+/g, " ").trim();
  if (!value || value.length < 12) return { result: "reject", reason: "empty_or_too_short" };
  if (CLEAR_NON_TRIP.test(value)) return { result: "reject", reason: "obvious_non_trip_content" };
  if (SUPPLY_INTENT.test(value) && !CUSTOMER_INTENT.test(value)) return { result: "reject", reason: "driver_offer_not_customer_request" };

  const formLike = REQUEST_FORM.test(value);
  const directRequest = CUSTOMER_INTENT.test(value) && TRIP_CONTEXT.test(value);
  if (!formLike && !directRequest) return { result: "reject", reason: "no_customer_request_signal" };

  const hasRoute = ROUTE.test(value) || /(من\s*.{2,70}\s*(?:إلى|الى)|من\s*.{2,70}\s*لمطار)/i.test(value);
  if (!hasRoute) return { result: "review", reason: "customer_request_but_route_incomplete" };
  return { result: "candidate", reason: formLike ? "request_form_pattern" : "customer_intent_and_trip_context" };
}

let passed = 0;
const counts = { candidate: 0, review: 0, reject: 0, contact_missing: 0 };
for (const sample of samples) {
  const result = classify(sample.text);
  const hasContact = Boolean(sample.phone || sample.username);
  if (!hasContact) counts.contact_missing++;
  counts[result.result]++;
  const safeToDeliver = result.result === "candidate" && hasContact;
  console.log([
    result.result.toUpperCase().padEnd(9),
    safeToDeliver ? "DELIVERY_ELIGIBLE" : "NO_DELIVERY",
    sample.name,
    result.reason,
    hasContact ? "contact=yes" : "contact=no"
  ].join(" | "));
  // Fixture expectations intentionally require ambiguous cases to remain out of delivery.
  const expected = sample.name === "request missing pickup" ? "review"
    : sample.name === "daughter school transport" ? "candidate"\n    : sample.name === "vague transport mention" ? "reject"
    : sample.name === "clear request but no contact" ? "candidate"
    : ["driver advertising seats", "driver offering rides", "driver availability", "company advertisement", "perfume advertisement", "group rules notice", "property advertisement", "job advertisement"].includes(sample.name) ? "reject"
    : "candidate";
  if (result.result === expected) passed++;
  else console.error("EXPECTATION MISMATCH:", sample.name, "expected", expected, "got", result.result);
}
console.log("\nSUMMARY", JSON.stringify({ total: samples.length, expected_classifications_passed: passed, ...counts }));
console.log("NOTE: Candidate means local-filter match only; live delivery remains disabled in this test.");
