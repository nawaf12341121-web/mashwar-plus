import test from "node:test";
import assert from "node:assert/strict";
import { classifyCandidateLocal, classifyCandidateWithAI } from "./local-classifier.js";

test("recognizes supported city names in a direct route", () => {
  const result = classifyCandidateLocal("احتاج مشوار من الخبر الى الدمام");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الخبر");
  assert.equal(result.to_city, "الدمام");
});

test("recognizes Dammam as the origin when the destination is outside coverage", () => {
  const result = classifyCandidateLocal("احتاج مشوار من الدمام الى الرياض");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.to_city, null);
});

test("recognizes city names surrounded by punctuation and Arabic normalization", () => {
  const result = classifyCandidateLocal("احتاج مشوار من (الدمام)، إلى الخبر!");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.to_city, "الخبر");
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

test("accepts a clear customer request without an origin or destination", () => {
  const result = classifyCandidateLocal("احتاج سائق يوصلني للمدرسة");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_area, null);
  assert.equal(result.from_city, null);
  assert.equal(result.to_area, null);
  assert.equal(result.to_city, null);
});

test("accepts a monthly delivery request without locations for all-area delivery", () => {
  const result = classifyCandidateLocal("ابي توصيل التزام شهري");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.trip_type, "monthly");
  assert.equal(result.from_area, null);
  assert.equal(result.to_area, null);
  assert.equal(result.from_city, null);
  assert.equal(result.to_city, null);
});

test("routes a customer request to its mentioned city even without a route", () => {
  const result = classifyCandidateLocal("ابي توصيل شهري في الدمام");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.from_city_source, "message_context");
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


test("AI semantic review rejects a driver offer even when it contains a route", async () => {
  const ai = {
    run: async (model, input) => ({
      response: {
        classification: "driver_offer",
        confidence: 0.98,
        from_area: null,
        to_area: null,
        from_city: null,
        to_city: null,
        trip_type: "unknown"
      }
    })
  };
  const result = await classifyCandidateWithAI(
    "متوفر توصيل من الدمام إلى الخبر والتواصل خاص",
    null,
    [],
    ai
  );
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, true);
});

test("AI semantic review accepts a customer asking who knows a driver", async () => {
  const ai = {
    run: async () => ({
      response: {
        classification: "customer_request",
        confidence: 0.94,
        from_area: "حي طيبة",
        to_area: "حي المنار",
        from_city: "الدمام",
        to_city: "الدمام",
        trip_type: "within_city"
      }
    })
  };
  const result = await classifyCandidateWithAI(
    "اللي يعرف سواق ينقل بنتي من حي طيبه إلى حي المنار الدمام يعلمني",
    null,
    [],
    ai
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.is_driver_or_service_ad, false);
  assert.equal(result.from_area, "حي طيبة");
  assert.equal(result.from_city, "الدمام");
});

test("AI semantic review refuses an invented origin not present in the message", async () => {
  const ai = {
    run: async () => ({
      response: {
        classification: "customer_request",
        confidence: 0.99,
        from_area: "حي الشاطئ",
        to_area: "الجامعة",
        from_city: "الدمام",
        to_city: "الدمام",
        trip_type: "within_city"
      }
    })
  };
  const result = await classifyCandidateWithAI(
    "أحتاج سائق من حي طيبة إلى الجامعة في الدمام",
    null,
    [],
    ai
  );
  assert.equal(result, null);
});

test("AI semantic review does not classify a vague message as a trip", async () => {
  const ai = {
    run: async () => ({
      response: {
        classification: "unclear",
        confidence: 0.91,
        from_area: null,
        to_area: null,
        from_city: null,
        to_city: null,
        trip_type: "unknown"
      }
    })
  };
  const result = await classifyCandidateWithAI("الله يوفق الجميع", null, [], ai);
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, false);
});

test("AI semantic review returns null when the AI binding is unavailable", async () => {
  const result = await classifyCandidateWithAI("مشوار من الدمام إلى الخبر", null, [], null);
  assert.equal(result, null);
});

test("a covered Dammam origin overrides an incorrect AI outside-coverage label", async () => {
  const ai = {
    run: async () => ({
      response: {
        classification: "customer_request",
        confidence: 0.96,
        from_area: null,
        to_area: null,
        from_city: null,
        to_city: null,
        trip_type: "between_cities",
        origin_coverage: "outside",
        origin_city_text: "الدمام"
      }
    })
  };
  const result = await classifyCandidateWithAI(
    "احتاج مشوار من الدمام الى الرياض",
    null,
    [],
    ai
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_city, "الدمام");
  assert.equal(result.origin_coverage_status, "covered");
});

test("an explicitly outside Riyadh origin remains outside even when destination is covered", async () => {
  const ai = {
    run: async () => ({
      response: {
        classification: "customer_request",
        confidence: 0.96,
        from_area: null,
        to_area: null,
        from_city: null,
        to_city: "الدمام",
        trip_type: "between_cities",
        origin_coverage: "outside",
        origin_city_text: "الرياض"
      }
    })
  };
  const result = await classifyCandidateWithAI(
    "احتاج مشوار من الرياض الى الدمام",
    null,
    [],
    ai
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.origin_coverage_status, "outside");
  assert.equal(result.origin_city_text, "الرياض");
});

test("a covered destination alone cannot be mistaken for the origin", async () => {
  const ai = {
    run: async () => ({
      response: {
        classification: "customer_request",
        confidence: 0.96,
        from_area: null,
        to_area: null,
        from_city: null,
        to_city: "الدمام",
        trip_type: "between_cities",
        origin_coverage: "outside",
        origin_city_text: "الدمام"
      }
    })
  };
  const result = await classifyCandidateWithAI(
    "احتاج مشوار من الرياض الى الدمام",
    null,
    [],
    ai
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.origin_coverage_status, "unknown");
});

// AI review contract tests also run in the branch CI.

test("AI semantic prompt includes real false-positive examples and contrasts them with customer requests", async () => {
  let capturedSystemPrompt = "";
  const ai = {
    run: async (_model, input) => {
      capturedSystemPrompt = input.messages.find(message => message.role === "system")?.content || "";
      return {
        response: {
          classification: "driver_offer",
          confidence: 0.95,
          from_area: null,
          to_area: null,
          from_city: null,
          to_city: null,
          trip_type: "unknown"
        }
      };
    }
  };

  await classifyCandidateWithAI(
    "بمشي بعد شوي للمطار الدمام اللي محتاج توصيل معي او يبي الدمام يتواصل معي خاص",
    null,
    [],
    ai
  );

  assert.match(capturedSystemPrompt, /بمشي بعد شوي للمطار الدمام اللي محتاج توصيل معي/);
  assert.match(capturedSystemPrompt, /موجود بحي النور المحتاج مشوار مطار/);
  assert.match(capturedSystemPrompt, /فاضي اللي محتاج توصيل بالخبر/);
  assert.match(capturedSystemPrompt, /إذا سرد الكاتب خطوطاً أو وجهات يقدم التوصيل بينها بصيغة تقريرية/);
  assert.match(capturedSystemPrompt, /توصيل من العزيزية إلى البحرين، توصيل من العزيزية إلى مطار الملك فهد بالدمام/);
  assert.match(capturedSystemPrompt, /أحتاج توصيل من العزيزية إلى مطار الملك فهد، من يقدر يوصلني؟/);
  assert.match(capturedSystemPrompt, /فيه أحد فاضي يوصلني بالخبر/);
  assert.match(capturedSystemPrompt, /محتاج توصيل للمطار/);
  assert.match(capturedSystemPrompt, /محتاج سواق للدمام/);
  assert.match(capturedSystemPrompt, /أبي أحد يوصلني للمطار/);
  assert.match(capturedSystemPrompt, /من عنده دينا/);
  assert.match(capturedSystemPrompt, /أحتاج مندوب/);
  assert.match(capturedSystemPrompt, /لا ترفض طلب العميل ولا تحوّله إلى driver_offer لمجرد وجود كلمات محتاج أو توصيل أو المطار/);
  assert.match(capturedSystemPrompt, /ابحث عن غرفه صغيره او غرفه سواق في حي الجسر/);
});


test("AI semantic review drops an invented destination area", async () => {
  const ai = {
    run: async () => ({
      response: {
        classification: "customer_request",
        confidence: 0.92,
        from_area: "حي طيبة",
        to_area: "حي الشاطئ",
        from_city: "الدمام",
        to_city: "الدمام",
        trip_type: "within_city"
      }
    })
  };
  const result = await classifyCandidateWithAI(
    "أحتاج سائق من حي طيبة إلى الجامعة في الدمام",
    null,
    [],
    ai
  );
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.to_area, null);
  assert.equal(result.to_city, "الدمام");
});

test("rejects Naqel competitor bot promotion", () => {
  const result = classifyCandidateLocal(
    "🤖 بوت ناقل تجربة فريدة للوصول للعميل بسهولة يجمع لك اكثر من ثلاثه الف مشوار يوميا"
  );
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, false);
});

test("rejects driver school-transport availability offers", () => {
  const result = classifyCandidateLocal(
    "متاح توصيل مدارس من الشاطئ والمزروعية لحي الواحة والريان والجامعين والروضة وهجر"
  );
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, true);
});

test("rejects passenger and airport transport advertisements", () => {
  const result = classifyCandidateLocal(
    "توصيل مشوار ركاب اغراض وغيرها من الخبر الدمام إلى الجبيل والعكس توصيل الى المطار وخارج المطار يتواصل معي"
  );
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, true);
});

test("rejects driver posts inviting people to send trips", () => {
  const result = classifyCandidateLocal(
    "مسافر ان شاء الله من الرياض إلى الدمام اللي يبي توصيل يتواصل معي"
  );
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, true);
});

test("rejects branded transport-service advertisements", () => {
  const result = classifyCandidateLocal(
    "دربك مضمون مع درب توصيل مشاوير داخل الاحساء ومن الاحساء للدمام والعكس بدون التزام شهري سيارة نظيفة واتساب"
  );
  assert.equal(result.is_clear_customer_request, false);
  assert.equal(result.is_driver_or_service_ad, true);
});

test("recognizes a customer asking for airport pickup with origin stated later", () => {
  const result = classifyCandidateLocal("من يوصل للمطار من حي طيبه");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_area, "حي طيبه");
});

test("accepts a clear destination-only customer request without inventing an origin", () => {
  const result = classifyCandidateLocal("من يوصلني الهاف مون");
  assert.equal(result.is_clear_customer_request, true);
  assert.equal(result.from_area, null);
  assert.equal(result.from_city, null);
});
