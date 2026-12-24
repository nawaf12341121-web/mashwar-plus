// Deterministic Arabic trip classifier. No external AI/API calls.
const CITIES = ["الدمام", "الخبر", "الظهران", "القطيف", "سيهات", "صفوى", "رأس تنورة", "الجبيل", "الأحساء"];
const CITY_ALIASES = [
  ["الدمام", "الدمام"], ["الخبر", "الخبر"], ["الظهران", "الظهران"],
  ["القطيف", "القطيف"], ["سيهات", "سيهات"], ["صفوى", "صفوى"],
  ["راس تنوره", "رأس تنورة"], ["راس تنورة", "رأس تنورة"],
  ["الجبيل", "الجبيل"], ["الاحساء", "الأحساء"],
  ["دمام", "الدمام"], ["خبر", "الخبر"], ["ظهران", "الظهران"],
  ["قطيف", "القطيف"], ["جبيل", "الجبيل"]
];

export function normalizeTripText(input) {
  return String(input || "")
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670ـ]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function cityMatches(value) {
  const found = [];
  for (const [alias, city] of CITY_ALIASES) {
    const normalizedAlias = normalizeTripText(alias);
    if (new RegExp("(^|\\s)" + normalizedAlias + "($|\\s)").test(value) && !found.includes(city)) found.push(city);
  }
  return found;
}

function cleanArea(value) {
  return String(value || "")
    .replace(/(شهري|شهريا|يومي|يوميا|اسبوعي|اسبوعيا|كل يوم|صباح|مساء|الساعة|الساعه|موعد الذهاب|ذهاب|عودة|روحه فقط|ذهاب فقط|الذهاب فقط)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100) || null;
}

function routeFromText(value) {
  const match = value.match(/من\s+(.{2,120}?)\s+(?:الي|الى|لل|ل)\s*(.{2,140})$/);
  if (!match) return null;
  return { from: match[1].trim(), to: match[2].trim() };
}

function rejectResult() {
  return {
    is_clear_customer_request: false,
    is_driver_or_service_ad: false,
    confidence: 0,
    from_city: null, from_city_source: "unknown", from_area: null,
    to_city: null, to_city_source: "unknown", to_area: null,
    trip_type: "unknown"
  };
}

function matchArea(segment, knownAreas = []) {
  const text = " " + normalizeTripText(segment) + " ";
  const matches = [];
  for (const area of knownAreas) {
    const normalizedName = normalizeTripText(area.name);
    const nameWithoutHay = normalizedName.replace(/^حي\s+/, "");
    if (!normalizedName || normalizedName === normalizeTripText(area.city)) continue;
    const aliases = [normalizedName, nameWithoutHay].filter(Boolean);
    if (nameWithoutHay === "91") aliases.push("91");
    const hit = aliases.some(alias => text.includes(" " + alias + " "));
    if (hit && !matches.some(item => normalizeTripText(item.name) === normalizedName)) matches.push(area);
  }
  // Ambiguous neighborhood names must not be assigned to an arbitrary city.
  return matches.length === 1 ? matches[0] : null;
}

export function classifyCandidateLocal(messageText, sourceCity = null, knownAreas = []) {
  const value = normalizeTripText(messageText);
  if (value.length < 6) return rejectResult();

  const nonTrip = /(عذر طبي|تقرير طبي|وظيفه|توظيف|للبيع|للايجار|تاجير|تنازل|عقار|شقه|فيلا|استراحه|قطع غيار|عطور|هدايا|كهرباء|الكترونيات|اعلان|اعلانات|نموذج معلومات السائق|معلومات السائق)/;
  const driverOffer = /(?:^|\s)انا\s+(?:سائق|سواق|سايق|كابتن)(?:\s|$)|(?:سائق|سواق|سايق|كابتن)\s+(?:متاح|متوفر|للتواصل|للجادين|خاص)|(?:متوفر|متواجد|متواجده|متوفره)\s*(?:[0-9]+\s*)?(?:مقاعد|مشاوير|توصيل|للمشاوير|للتوصيل)|عندي\s+(?:مقاعد|سياره|مشاوير)|الي\s+يبي\s+مشوار|اللي\s+يبي\s+مشوار|الي\s+تبي\s+مشوار|اللي\s+تبي\s+مشوار|للتواصل\s+خاص|اوصل\s+(?:من|الى|الي)|رحلات\s+(?:يوميه|يومية)|خط\s+(?:يومي|يوميه)|متاح\s+للتوصيل/;
  if (nonTrip.test(value) || driverOffer.test(value)) return rejectResult();

  const customerIntent = /(احتاج|اختاج|ابي|ابغى|ابغا|محتاج|محتاجه|بغيت|مطلوب|طلب مشوار|ادور|ابحث عن|مين يقدر|من يقدر|مين عنده|هل يوجد|فيه احد|ابي احد|ابغى احد|احتاج احد|يوصلني|يوصلنا|توديني|تودينا|ممكن توصيل|ممكن احد|نموذج طلب توصيل|طلب توصيل شهري|التزام شهري|ابحث عن توصيل|احتاج توصيل)/;
  const transport = /(سواق|سائق|سايق|مشوار|توصيل|يوصل|توصل|سياره|نقل|مواصلات|دوام|مدرسه|جامعه|روحه|رجعه)/;
  const hasFormFields = /مكان المنزل/.test(value) && /مكان الدوام/.test(value);
  if (!customerIntent.test(value) || (!transport.test(value) && !hasFormFields)) return rejectResult();

  let from = null, to = null, fromCity = null, toCity = null;
  let fromSource = "unknown", toSource = "unknown";

  if (hasFormFields) {
    const home = value.match(/مكان المنزل\s*([^،,]{2,100}?)(?=مكان الدوام|موعد|وقت|$)/);
    const work = value.match(/مكان الدوام\s*([^،,]{2,100}?)(?=موعد|وقت|$)/);
    if (home) {
      from = home[1].trim();
      const homeArea = matchArea(from, knownAreas);
      const homeCities = cityMatches(from);
      if (homeArea) { fromCity = homeArea.city; fromSource = "area"; from = homeArea.name; }
      else if (homeCities.length === 1) { fromCity = homeCities[0]; fromSource = "explicit"; }
    }
    if (work) {
      to = work[1].trim();
      const workArea = matchArea(to, knownAreas);
      const workCities = cityMatches(to);
      if (workArea) { toCity = workArea.city; toSource = "area"; to = workArea.name; }
      else if (workCities.length === 1) { toCity = workCities[0]; toSource = "explicit"; }
    }
  } else {
    const route = routeFromText(value);
    if (route) {
      from = route.from;
      to = route.to;
      const fromAreaMatch = matchArea(from, knownAreas);
      const toAreaMatch = matchArea(to, knownAreas);
      const fromCities = cityMatches(from);
      const toCities = cityMatches(to);
      if (fromAreaMatch) {
        fromCity = fromAreaMatch.city;
        fromSource = "area";
        from = fromAreaMatch.name;
      } else if (fromCities.length === 1) { fromCity = fromCities[0]; fromSource = "explicit"; }
      if (toAreaMatch) {
        toCity = toAreaMatch.city;
        toSource = "area";
        to = toAreaMatch.name;
      } else if (toCities.length === 1) { toCity = toCities[0]; toSource = "explicit"; }
    }
  }

  // Keep an explicit but unmapped origin; delivery will be limited to ALL_CITIES captains.
  if (!from) {
    const originMatch = value.match(/(?:^|\s)من\s+(.{2,120}?)(?=\s+(?:الي|الى|لل|ل)\s|[،,]|$)/);
    if (originMatch) from = originMatch[1].trim();
  }
  // If exactly one supported city is named anywhere in the message, use it
  // as context for neighborhood endpoints that are not mapped in the areas table.
  // Never override an endpoint already resolved to a specific city.
  const messageCities = cityMatches(value);
  if (messageCities.length === 1) {
    const contextualCity = messageCities[0];
    if (from && !fromCity) {
      fromCity = contextualCity;
      fromSource = "message_context";
    }
    if (to && !toCity) {
      toCity = contextualCity;
      toSource = "message_context";
    }
  }

  if (from && !fromCity) {
    const originArea = matchArea(from, knownAreas);
    const originCities = cityMatches(from);
    if (originArea) {
      fromCity = originArea.city;
      fromSource = "area";
      from = originArea.name;
    } else if (originCities.length === 1) {
      fromCity = originCities[0];
      fromSource = "explicit";
    }
  }
  if (!from) return rejectResult();
  if (fromCity && !CITIES.includes(fromCity)) fromCity = null;

  const tripType = /(شهري|التزام شهري|طلب توصيل شهري)/.test(value)
    ? "monthly"
    : /(يومي|كل يوم|يوميا)/.test(value)
      ? "daily"
      : toCity && fromCity === toCity ? "within_city"
        : toCity ? "between_cities" : "unknown";

  return {
    is_clear_customer_request: true,
    is_driver_or_service_ad: false,
    confidence: 0.9,
    from_city: fromCity,
    from_city_source: fromSource,
    from_area: cleanArea(from),
    to_city: toCity,
    to_city_source: toSource,
    to_area: cleanArea(to),
    trip_type: tripType
  };
}
