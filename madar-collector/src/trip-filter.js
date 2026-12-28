const REQUEST_INTENT = /(أحتاج|احتاج|ابي|أبي|ابغى|أبغى|أبغى أحد|ابي احد|أبي أحد|محتاج(?:ة)?|مطلوب(?:ة)?|من يقدر|مين يقدر|من عنده|مين عنده|فيه أحد|في احد|فيه احد|من فاضي|مين فاضي|أبحث عن|ابحث عن|أدور على|ادور على|أريد|اريد|ودي أحد|ودي احد|عندي.{0,45}(?:أبي|ابي|أحتاج|احتاج|أبغى|ابغى)|لو سمحت.{0,35}(?:يوصل|ينقل|يستلم))/i;
const SERVICE_OR_ITEM = /(مشوار|مشاوير|توصيل|يوصل(?:ني|ه|ها|هم)?|توصّل|سواق|سائق|سايق|مندوب|دينا|وانيت|سطحة|نقل|ينقل|نقل(?:ة)?|عفش|أثاث|اثاث|غرفة نوم|مجلس|كنب|ثلاجة|ثلاجه|غسالة|غساله|مكيف|مكيفات|جهاز|أغراض|اغراض|أغراضي|اغراضي|كرتون|كراتين|هدية|هديه|طلب|طلبات|استلام|شحنة|شحنه|مدرسة|مدرسه|جامعة|جامعه|دوام|مطار|مستشفى|سيارة|سياره|راكب|مشوار)/i;
const STRONG_REQUEST = /(?:أحتاج|احتاج|ابي|أبي|ابغى|أبغى|محتاج(?:ة)?|مطلوب(?:ة)?).{0,45}(?:سواق|سائق|سايق|مندوب|دينا|وانيت|سطحة|نقل|توصيل|مشوار|مشاوير|يوصل|ينقل|استلام)|(?:من فاضي|مين فاضي|فيه أحد|في احد|فيه احد).{0,35}(?:يوصلني|يوصل|ينقل|يستلم|توصيل)/i;
const DRIVER_OFFER = /(?:جاهز|جاهزين|متوفر|متوفرين|أوصل لكم|اوصل لكم|أوصل|اوصل|للتوصيل|توصيل مشاوير|أقبل مشاوير|اقبل مشاوير|عندي سيارة وأوصل|عندي سياره واوصل|خدمات توصيل)/i;
const TRAVEL_OFFER = /(?:طالع|رايح|متجه|متوجه).{0,80}(?:اللي محتاج|للي يحتاج|من يحتاج|توصيل شي|توصيل شيء)/i;\nconst JOB_POST = /(?:مطلوب موظف|مطلوبة موظفة|وظيفة شاغرة|فرصة عمل|دوام كامل في شركة|إرسال السيرة الذاتية|ارسال السيرة الذاتية)/i;\nconst INTERNAL_MOVE = /(?:من غرفة إلى غرفة|من غرفه الى غرفه|داخل البيت|داخل المنزل|من غرفة لغرفة|من غرفه لغرفه)/i;

export function classifyTripRequest(messageText) {
  const text = String(messageText || "").replace(/\s+/g, " ").trim();
  if (!text) return { accepted: false, reason: "empty" };
  if (text.length < 6) return { accepted: false, reason: "too_short" };
  if (INTERNAL_MOVE.test(text)) return { accepted: false, reason: "internal_house_move" };\n  if (JOB_POST.test(text)) return { accepted: false, reason: "job_post" };\n  if (TRAVEL_OFFER.test(text)) return { accepted: false, reason: "driver_offer" };

  const hasIntent = REQUEST_INTENT.test(text);
  const hasService = SERVICE_OR_ITEM.test(text);
  if (DRIVER_OFFER.test(text) && !hasIntent) {
    return { accepted: false, reason: "driver_offer" };
  }
  if (STRONG_REQUEST.test(text) || (hasIntent && hasService)) {
    return { accepted: true, reason: "broad_trip_candidate" };
  }
  return { accepted: false, reason: "no_combined_request_signal" };
}
