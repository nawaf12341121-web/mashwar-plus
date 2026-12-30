import { classifyCandidateWithAI } from "./local-classifier.js";
import { buildContactUrl, getContactButton, cleanOutgoingTripText, inspectForwardedMessage } from "./contact-links.js";
import { buildRecentExactMessageTripsPath, findFirstExactMessageTrip, isDuplicateExactMessageTrip } from "./message-dedupe.js";

const CITIES = ["الدمام", "الخبر", "الظهران", "القطيف", "سيهات", "صفوى", "رأس تنورة", "الجبيل", "الأحساء"];
const ALL_CITIES = "جميع المناطق أدناه";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      const telegram_setup = env.TELEGRAM_BOT_TOKEN
        ? await ensureTelegramWebhook(env)
        : { ok: false, reason: "missing_telegram_bot_token" };
      const database_setup = await checkDatabase(env);
      return json({
        ok: true,
        service: "Mashwar Plus",
        status: "ready",
        delivery_enabled: env.DELIVERY_ENABLED === "true",
        telegram_setup,
        database_setup
      });
    }

    if (request.method === "POST" && url.pathname === "/internal/ingest-trip") {
      if (!env.SUPABASE_SERVICE_ROLE_KEY || request.headers.get("X-Madar-Ingest-Secret") !== env.SUPABASE_SERVICE_ROLE_KEY) {
        return new Response("Unauthorized", { status: 401 });
      }
      try {
        const candidate = await request.json();
        const result = await reviewAndStoreTrip(candidate, env, ctx);
        return json(result, 200);
      } catch (error) {
        const stage = error?.stage || "request_processing";
        console.error("ingest_trip_failed", JSON.stringify({ stage, error: String(error?.message || "unknown").slice(0, 160) }));
        const detail = String(error?.message || "unknown").replace(/sb_secret_[A-Za-z0-9_]+/g, "[redacted]").slice(0, 180);
        return json({ accepted: false, error: "processing_failed", stage, detail }, 503);
      }
    }

    if (request.method === "POST" && url.pathname === "/telegram/webhook") {
      if (env.WEBHOOK_SECRET) {
        const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
        if (supplied !== env.WEBHOOK_SECRET) {
          console.error("telegram_webhook_rejected_secret_mismatch");
          return new Response("Unauthorized", { status: 401 });
        }
      }
      let update;
      try {
        update = await request.json();
      } catch (error) {
        console.error("telegram_webhook_invalid_json");
        return new Response("Bad Request", { status: 400 });
      }
      // Acknowledge Telegram immediately; do database work after the webhook response.
      ctx.waitUntil(processTelegramUpdate(update, env));
      return new Response("ok");
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(Promise.all([
      ensureTelegramWebhook(env),
      notifyExpiredTrials(env)
    ]));
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

async function telegram(method, payload, env) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Missing TELEGRAM_BOT_TOKEN");
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!result.ok) throw new Error(result.description || "Telegram API error");
  return result.result;
}

async function ensureTelegramWebhook(env) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.error("telegram_webhook_setup_skipped_missing_bot_token");
    return { ok: false, reason: "missing_telegram_bot_token" };
  }
  const webhookUrl = env.TELEGRAM_WEBHOOK_URL || "https://mashwar-plus.nawaf12341121.workers.dev/telegram/webhook";
  const payload = {
    url: webhookUrl,
    allowed_updates: ["message", "callback_query"],
    max_connections: 10
  };
  if (env.WEBHOOK_SECRET) payload.secret_token = env.WEBHOOK_SECRET;
  try {
    await telegram("setWebhook", payload, env);
    await telegram("setMyCommands", {
      commands: [
        { command: "start", description: "بدء التسجيل في دليل المشاوير" },
        { command: "city", description: "اختيار المدينة أو تغييرها" },
        { command: "status", description: "عرض حالة التجربة والاشتراك" },
        { command: "subscribe", description: "طلب الاشتراك الشهري" },
        { command: "help", description: "عرض المساعدة والأوامر" }
      ]
    }, env);
    const info = await telegram("getWebhookInfo", {}, env);
    const result = {
      ok: Boolean(info?.url === webhookUrl && !info?.last_error_message),
      webhook_configured: Boolean(info?.url === webhookUrl),
      pending_update_count: info?.pending_update_count || 0,
      last_error_message: info?.last_error_message || null
    };
    console.log("telegram_webhook_setup_result", JSON.stringify(result));
    return result;
  } catch (error) {
    const message = String(error?.message || error).slice(0, 180);
    console.error("telegram_webhook_setup_failed", message);
    return { ok: false, reason: message };
  }
}

async function checkDatabase(env) {
  try {
    await db("captains?select=id&limit=1", env);
    return { ok: true, service: "supabase_rest", reachable: true };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 180);
    console.error("database_health_check_failed", message);
    return { ok: false, service: "supabase_rest", reason: message };
  }
}

async function db(path, env, options = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing Supabase Worker secrets");
  }
  const supabaseUrl = String(env.SUPABASE_URL).trim().replace(/\/+$/, "").replace(/\/rest\/v1$/i, "");
  const supabaseKey = String(env.SUPABASE_SERVICE_ROLE_KEY).trim();
  if (!/^https:\/\//i.test(supabaseUrl) || !supabaseKey) {
    throw new Error("Invalid Supabase Worker configuration");
  }
  const headers = {
    apikey: supabaseKey,
    "content-type": "application/json",
    prefer: options.prefer || "return=representation",
    ...(options.headers || {})
  };
  // Supabase secret API keys (sb_secret_*) are accepted via apikey only.
  // Legacy service_role JWTs also need the Authorization bearer header.
  if (!String(supabaseKey).startsWith("sb_secret_")) {
    headers.authorization = `Bearer ${supabaseKey}`;
  }
  const requestUrl = supabaseUrl + "/rest/v1/" + String(path).replace(/^\/+/, "");
  const requestOptions = { ...options, headers };
  const method = String(options.method || "GET").toUpperCase();
  const maxAttempts = method === "GET" ? 3 : 1;
  let response;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      response = await fetch(requestUrl, requestOptions);
      if (response.ok || (response.status < 500 && response.status !== 429) || attempt === maxAttempts - 1) break;
    } catch (error) {
      if (attempt === maxAttempts - 1) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
  }
  if (!response) throw new Error("Supabase request failed without a response");
  if (!response.ok) throw new Error("Supabase error " + response.status + ": " + (await response.text()).slice(0, 300));
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

function extractSaudiMobile(messageText) {
  const matches = String(messageText || "").match(/(?:^|[^\d])((?:00966|\+?966|0)?[\s().-]*5(?:[\s().-]*\d){8})(?!\d)/g) || [];
  for (const raw of matches) {
    let digits = raw.replace(/\D/g, "");
    if (digits.startsWith("00966")) digits = digits.slice(2);
    if (digits.startsWith("966")) {
      if (digits.length === 12 && digits.startsWith("9665")) return digits;
    } else if (digits.startsWith("05")) {
      if (digits.length === 10) return "966" + digits.slice(1);
    } else if (digits.startsWith("5") && digits.length === 9) {
      return "966" + digits;
    }
  }
  return null;
}

function validCandidate(c) {
  if (!c || typeof c !== "object") return false;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(c.source_id || ""))) return false;
  if (!/^-?\d+$/.test(String(c.telegram_chat_id || ""))) return false;
  if (!/^\d+$/.test(String(c.telegram_message_id || ""))) return false;
  if (!/^\d+$/.test(String(c.sender_telegram_user_id || ""))) return false;
  const username = String(c.sender_username || "").trim();
  if (username && !/^[A-Za-z0-9_]{5,32}$/.test(username)) return false;
  if (typeof c.message_text !== "string" || !c.message_text.trim() || c.message_text.length > 10000) return false;
  return true;
}

async function reviewAndStoreTrip(candidate, env, ctx) {
  let stage = "candidate_validation";
  try {
    if (!validCandidate(candidate)) return { accepted: false, reason: "invalid_candidate" };

    stage = "source_lookup";
    const source = await db(
      `sources?id=eq.${encodeURIComponent(candidate.source_id)}&is_enabled=eq.true&permission_status=eq.approved&select=id,telegram_chat_id,city&limit=1`,
      env
    );
    if (!source.length || String(source[0].telegram_chat_id) !== String(candidate.telegram_chat_id)) {
      return { accepted: false, reason: "source_not_approved_or_chat_mismatch" };
    }

    stage = "area_lookup";
    const knownAreas = await db("areas?is_active=eq.true&select=name,city", env);
    const username = String(candidate.sender_username || "").trim();
    const phone = extractSaudiMobile(candidate.message_text);
    const contactUrl = buildContactUrl({ username, phone, userId: candidate.sender_telegram_user_id });

    stage = "ai_classification";
    let aiReview;
    try {
      if (!env.AI || typeof env.AI.run !== "function") {
        throw new Error("Workers AI binding AI is unavailable");
      }
      aiReview = await classifyCandidateWithAI(
        candidate.message_text,
        source[0].city || null,
        knownAreas,
        env.AI
      );
    } catch (aiError) {
      const detail = String(aiError?.message || aiError)
        .replace(/sb_secret_[A-Za-z0-9_]+/g, "[redacted]")
        .slice(0, 180);
      try {
        await db("ai_review_logs?on_conflict=telegram_chat_id,telegram_message_id", env, {
          method: "POST",
          prefer: "resolution=merge-duplicates,return=minimal",
          body: JSON.stringify([{
            source_id: candidate.source_id,
            telegram_chat_id: candidate.telegram_chat_id,
            telegram_message_id: candidate.telegram_message_id,
            message_text: candidate.message_text,
            model_name: "@cf/zai-org/glm-4.7-flash",
            ai_status: "failed",
            ai_classification: "unclear",
            accepted_by_ai: null,
            reason: "تعذر فحص الرسالة بسبب خطأ في خدمة الذكاء الاصطناعي",
            error_message: detail
          }])
        });
      } catch (logError) {
        console.error("ai_failure_log_write_failed", String(logError?.message || logError).slice(0, 160));
      }
      throw aiError;
    }
    const classification = aiReview?.ai_classification || "unclear";
    const confidence = Number(aiReview?.confidence);
    const acceptedByAI = Boolean(
      aiReview &&
      classification === "customer_request" &&
      aiReview.origin_coverage_status !== "outside" &&
      aiReview.is_clear_customer_request === true &&
      aiReview.is_driver_or_service_ad === false &&
      Number.isFinite(confidence) &&
      confidence >= 0.75
    );

    const reason = !aiReview
      ? "لم يرجع الذكاء الاصطناعي نتيجة قابلة للاستخدام"
      : classification === "customer_request"
        ? (aiReview?.origin_coverage_status === "outside"
          ? "عميل خارج التغطية — مدينة الانطلاق: " + (aiReview.origin_city_text || "غير محددة")
          : acceptedByAI ? "طلب عميل واضح" : "طلب عميل لكن مستوى الثقة أقل من الحد المعتمد")
        : classification === "driver_offer"
          ? "إعلان أو عرض خدمة من كابتن"
          : classification === "unrelated"
            ? "رسالة خارج نطاق المشاوير والتوصيل"
            : "الرسالة غير واضحة أو لا توجد قرائن كافية لتحديد النية";

    const usage = aiReview?.ai_usage || {};
    const promptTokens = usage.prompt_tokens === null || usage.prompt_tokens === undefined
      ? null
      : (Number.isFinite(Number(usage.prompt_tokens)) ? Number(usage.prompt_tokens) : null);
    const completionTokens = usage.completion_tokens === null || usage.completion_tokens === undefined
      ? null
      : (Number.isFinite(Number(usage.completion_tokens)) ? Number(usage.completion_tokens) : null);
    const totalTokens = usage.total_tokens === null || usage.total_tokens === undefined
      ? (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null)
      : (Number.isFinite(Number(usage.total_tokens)) ? Number(usage.total_tokens) : null);

    let estimatedCost = null;
    const inputRate = Number(env.AI_COST_PER_1K_INPUT_USD);
    const outputRate = Number(env.AI_COST_PER_1K_OUTPUT_USD);
    if (
      promptTokens !== null && completionTokens !== null &&
      Number.isFinite(inputRate) && inputRate >= 0 &&
      Number.isFinite(outputRate) && outputRate >= 0
    ) {
      estimatedCost = (promptTokens * inputRate + completionTokens * outputRate) / 1000;
    }

    stage = "ai_review_log_write";
    await db("ai_review_logs?on_conflict=telegram_chat_id,telegram_message_id", env, {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: JSON.stringify([{
        source_id: candidate.source_id,
        telegram_chat_id: candidate.telegram_chat_id,
        telegram_message_id: candidate.telegram_message_id,
        message_text: candidate.message_text,
        model_name: "@cf/zai-org/glm-4.7-flash",
        ai_status: aiReview ? "completed" : "invalid_output",
        ai_classification: aiReview ? classification : "unclear",
        accepted_by_ai: aiReview ? acceptedByAI : null,
        reason,
        confidence: aiReview?.confidence ?? null,
        from_city: aiReview?.from_city ?? null,
        from_area: aiReview?.from_area ?? null,
        to_city: aiReview?.to_city ?? null,
        to_area: aiReview?.to_area ?? null,
        trip_type: aiReview?.trip_type ?? null,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
        estimated_cost_usd: estimatedCost
      }])
    });

    try {
      await checkAiUsageAlerts(env);
    } catch (alertError) {
      console.warn("ai_usage_alert_check_failed", String(alertError?.message || alertError).slice(0, 140));
    }

    console.log("ai_review_decision", JSON.stringify({
      status: aiReview ? "completed" : "invalid_output",
      classification,
      accepted_by_ai: acceptedByAI,
      confidence: aiReview?.confidence ?? null,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens
    }));

    if (!acceptedByAI) {
      stage = "rejected_message_write";
      const storedClassification = classification === "driver_offer"
        ? "captain_offer"
        : classification === "unrelated"
          ? "irrelevant"
          : "uncertain";
      await db("incoming_messages?on_conflict=telegram_chat_id,telegram_message_id", env, {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: JSON.stringify([{
          source_id: candidate.source_id,
          telegram_message_id: candidate.telegram_message_id,
          telegram_chat_id: candidate.telegram_chat_id,
          sender_telegram_user_id: candidate.sender_telegram_user_id,
          sender_username: username || null,
          message_text: candidate.message_text,
          message_date: candidate.message_date || null,
          classification: storedClassification,
          processing_status: aiReview ? "ignored" : "failed"
        }])
      });
      return {
        accepted: false,
        reason: aiReview ? reason : "ai_invalid_output",
        classification,
        confidence: aiReview?.confidence ?? null
      };
    }

    stage = "incoming_message_write";
    const incoming = await db("incoming_messages?on_conflict=telegram_chat_id,telegram_message_id", env, {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
      body: JSON.stringify([{
        source_id: candidate.source_id,
        telegram_message_id: candidate.telegram_message_id,
        telegram_chat_id: candidate.telegram_chat_id,
        sender_telegram_user_id: candidate.sender_telegram_user_id,
        sender_username: username || null,
        message_text: candidate.message_text,
        message_date: candidate.message_date || null,
        classification: "trip",
        processing_status: "processed"
      }])
    });

    let incomingId = incoming[0]?.id;
    if (!incomingId) {
      stage = "incoming_message_lookup";
      const existing = await db(
        `incoming_messages?telegram_chat_id=eq.${candidate.telegram_chat_id}&telegram_message_id=eq.${candidate.telegram_message_id}&select=id&limit=1`,
        env
      );
      incomingId = existing[0]?.id;
    }
    if (!incomingId) throw new Error("Could not resolve stored incoming message");

    stage = "trip_write";
    const allowedTripTypes = ["within_city", "between_cities", "monthly", "daily"];
    const tripType = allowedTripTypes.includes(aiReview.trip_type) ? aiReview.trip_type : "unknown";
    await db("trips?on_conflict=incoming_message_id", env, {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=minimal",
      body: JSON.stringify([{
        incoming_message_id: incomingId,
        message_text: candidate.message_text,
        from_city: CITIES.includes(aiReview.from_city) ? aiReview.from_city : null,
        from_area: aiReview.from_area || null,
        to_city: CITIES.includes(aiReview.to_city) ? aiReview.to_city : null,
        to_area: aiReview.to_area || null,
        trip_type: tripType,
        contact_user_id: candidate.sender_telegram_user_id,
        contact_username: username || null,
        contact_url: contactUrl,
        contact_available: Boolean(contactUrl),
        status: "active"
      }])
    });

    stage = "trip_readback";
    const trips = await db(
      `trips?incoming_message_id=eq.${incomingId}&select=id,from_city,to_city,trip_type,contact_url&limit=1`,
      env
    );
    if (!trips[0]) throw new Error("Trip row was not created");

    const deliveryEnabled = env.DELIVERY_ENABLED === "true" && env.DELIVERY_APPROVED === "true";
    return {
      accepted: true,
      trip_id: trips[0].id,
      delivery_enabled: deliveryEnabled,
      awaiting_forward: true
    };
  } catch (error) {
    const detail = String(error?.message || error).slice(0, 240);
    console.error("trip_review_stage_failed", JSON.stringify({ stage, error: detail }));
    const tagged = new Error(`${stage}_failed: ${detail}`);
    tagged.stage = stage;
    throw tagged;
  }
}
async function deliverTrip(trip, messageText, env) {
  // Deliver to captains in either endpoint city, plus the all-areas audience.
  // Set removes duplicate cities for within-city trips.
  const deliveryCities = [...new Set(
    [trip.from_city, trip.to_city].filter(city => CITIES.includes(city))
  )];
  deliveryCities.push(ALL_CITIES);
  const cityFilter = deliveryCities
    .map(city => `city.eq.${encodeURIComponent(city)}`)
    .join(",");
  const captains = await db(
    `captains?or=(${cityFilter})&is_active=eq.true&select=id,telegram_user_id`,
    env
  );
  if (!captains.length) return;

  const ids = captains.map(c => c.id);
  const subs = await db(
    `subscriptions?captain_id=in.(${ids.join(",")})&select=captain_id,status,trial_ends_at,ends_at,created_at&order=created_at.desc`,
    env
  );
  const latest = new Map();
  for (const sub of subs) if (!latest.has(sub.captain_id)) latest.set(sub.captain_id, sub);

  const now = Date.now();
  const eligible = captains.filter(c => {
    const sub = latest.get(c.id);
    if (!sub) return false;
    if (sub.status === "trial") return Boolean(sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now);
    if (sub.status === "active") return Boolean(sub.ends_at && new Date(sub.ends_at).getTime() > now);
    return false;
  });

  const contactButton = getContactButton(trip.contact_url);
  const outgoingMessageText = cleanOutgoingTripText(messageText);
  
  for (const captain of eligible) {
    const reservation = await db("delivery_logs?on_conflict=trip_id,captain_id", env, {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
      body: JSON.stringify([{
        trip_id: trip.id,
        captain_id: captain.id,
        status: "skipped"
      }])
    });
    if (!reservation.length) continue;

    const logId = reservation[0].id;
    try {
      const payload = {
        chat_id: captain.telegram_user_id,
        text: outgoingMessageText,
        disable_web_page_preview: true
      };
      // Prefer direct chat links; if only a Telegram ID exists, the button opens
      // the sender's profile. If Telegram rejects that deep link due to privacy,
      // retry the trip without a button so delivery itself is never lost.
      if (contactButton) {
        payload.reply_markup = { inline_keyboard: [[contactButton]] };
      }
      let sent;
      try {
        sent = await telegram("sendMessage", payload, env);
      } catch (sendError) {
        const detail = String(sendError?.message || "");
        if (contactButton?.url?.startsWith("tg://user?id=") && /BUTTON_USER_INVALID/i.test(detail)) {
          delete payload.reply_markup;
          sent = await telegram("sendMessage", payload, env);
        } else {
          throw sendError;
        }
      }
      await db(`delivery_logs?id=eq.${logId}`, env, {
        method: "PATCH",
        body: JSON.stringify({ status: "sent", telegram_message_id: sent.message_id, error_message: null })
      });
    } catch (error) {
      await db(`delivery_logs?id=eq.${logId}`, env, {
        method: "PATCH",
        body: JSON.stringify({ status: "failed", error_message: String(error?.message || "send failed").slice(0, 250) })
      });
    }
  }
}

const ADMIN_CONTACT_URL = "https://t.me/madar65";

function isAdmin(id, env) {
  return Boolean(env.ADMIN_TELEGRAM_USER_ID) && String(id || "") === String(env.ADMIN_TELEGRAM_USER_ID);
}

async function publishForwardedTrip(chatId, tripId, forwardedMessage, env) {
  const isForward = Boolean(
    forwardedMessage?.forward_origin ||
    forwardedMessage?.forward_from ||
    forwardedMessage?.forward_sender_name
  );
  if (!isForward) {
    return telegram("sendMessage", {
      chat_id: chatId,
      text: "أمر التوزيع لازم يكون ردّاً على الرسالة الأصلية المحوّلة من مدار."
    }, env);
  }

  const trips = await db(
    "trips?id=eq." + encodeURIComponent(tripId) +
    "&status=eq.active&select=id,from_city,to_city,trip_type,contact_url,incoming_message_id&limit=1",
    env
  );
  const trip = trips[0];
  if (!trip) {
    return telegram("sendMessage", {
      chat_id: chatId,
      text: "ما لقيت مشواراً نشطاً بهذا المعرّف. لم يتم التوزيع."
    }, env);
  }

  const incomingRows = await db(
    "incoming_messages?id=eq." + encodeURIComponent(trip.incoming_message_id) +
    "&select=sender_telegram_user_id,message_text&limit=1",
    env
  );
  const incoming = incomingRows[0];
  const forwardedText = String(forwardedMessage.text || forwardedMessage.caption || "").trim();
  if (!incoming || forwardedText !== String(incoming.message_text || "").trim()) {
    return telegram("sendMessage", {
      chat_id: chatId,
      text: "الرسالة المحوّلة لا تطابق نص المشوار المحفوظ. لم يتم التوزيع."
    }, env);
  }

  const origin = forwardedMessage.forward_origin || null;
  const forwardedSenderId = origin?.type === "user"
    ? String(origin.sender_user?.id || "")
    : String(forwardedMessage.forward_from?.id || "");
  if (forwardedSenderId && forwardedSenderId !== String(incoming.sender_telegram_user_id)) {
    return telegram("sendMessage", {
      chat_id: chatId,
      text: "هوية صاحب الرسالة المحوّلة لا تطابق سجل المشوار. لم يتم التوزيع."
    }, env);
  }

  // Suppress only byte-for-byte identical message text that already reached
  // the bot within the previous five minutes. Different wording/details remain
  // independent trips. This check is deliberately at publication time so it
  // cannot block AI review or prevent Madar from retaining the original input.
  const exactMessageText = String(incoming.message_text || "");
  const duplicateWindowStart = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  let recentExactTrips = null;
  try {
    recentExactTrips = await db(
      buildRecentExactMessageTripsPath(exactMessageText, duplicateWindowStart),
      env
    );
  } catch (dedupeError) {
    // Fail open: a duplicate-check outage must not block a legitimate customer request.
    console.warn("trip_duplicate_check_failed_fail_open", JSON.stringify({
      trip_id: trip.id,
      error: String(dedupeError?.message || dedupeError).slice(0, 140)
    }));
  }

  const firstExactTrip = findFirstExactMessageTrip(recentExactTrips);
  if (firstExactTrip && isDuplicateExactMessageTrip(trip.id, recentExactTrips)) {
    console.log("trip_duplicate_suppressed", JSON.stringify({
      trip_id: trip.id,
      first_trip_id: firstExactTrip.id,
      window_minutes: 5
    }));
    return telegram("sendMessage", {
      chat_id: chatId,
      text: "تم تجاهل النسخة المطابقة؛ وصلت رسالة بنفس النص خلال آخر 5 دقائق. لم يتم توزيعها مرة ثانية."
    }, env);
  }

  const deliveryEnabled = env.DELIVERY_ENABLED === "true" && env.DELIVERY_APPROVED === "true";
  if (deliveryEnabled) await deliverTrip(trip, forwardedText, env);

  return telegram("sendMessage", {
    chat_id: chatId,
    text: deliveryEnabled
      ? "تم التحقق من التحويل وربطه بالمشوار. بدأ التوزيع مرة واحدة حسب المناطق والاشتراكات."
      : "تم التحقق من التحويل وحفظ المشوار. التوزيع متوقف حالياً حسب إعدادات البوت."
  }, env);
}

async function reportForwardedMessage(chatId, message, env) {
  const result = inspectForwardedMessage(message);
  const originLabels = {
    user: "حساب مستخدم",
    hidden_user: "مستخدم أخفى هويته",
    chat: "رسالة باسم مجموعة أو محادثة",
    channel: "منشور قناة",
    unknown: "غير معروف"
  };
  const contactButton = getContactButton(result.contactUrl);
  const lines = [
    "فحص رسالة محوّلة — اختبار فقط",
    "لم تُحفظ الرسالة ولم تُرسل للكباتن.",
    "",
    "مصدر التحويل: " + (originLabels[result.originType] || result.originType),
    "الاسم الظاهر: " + (result.senderName || "غير متاح"),
    "معرّف مستخدم في بيانات تيليجرام: " + (result.hasSenderUserId ? "نعم" : "لا"),
    "اسم المستخدم: " + (result.username ? "@" + result.username : "غير متاح"),
    "التواصل: " + (contactButton
      ? (result.contactUrl.startsWith("https://t.me/") ? "محادثة مباشرة عبر تيليجرام"
        : result.contactUrl.startsWith("https://wa.me/") ? "محادثة مباشرة عبر واتساب"
        : "فتح صفحة حساب صاحب المشوار")
      : "غير متاح")
  ];
  return telegram("sendMessage", {
    chat_id: chatId,
    text: lines.join("\\n"),
    ...(contactButton ? { reply_markup: { inline_keyboard: [[contactButton]] } } : {}),
    disable_web_page_preview: true
  }, env);
}

async function handleUpdate(update, env) {
  if (update.message) {
    const m = update.message;
    const t = (m.text || "").trim();
    const u = m.from;
    if (!u || u.is_bot || m.chat?.type !== "private") return;

    if (isAdmin(u.id, env) && (m.forward_origin || m.forward_from || m.forward_sender_name)) {
      // The next /publish reply carries the exact stored trip ID.
      // Ignore this standalone forward so manual tests cannot trigger distribution.
      return;
    }

    if (isAdmin(u.id, env) && t.startsWith("/publish")) {
      const match = t.match(/^\/publish(?:@\w+)?\s+([0-9a-f-]{36})$/i);
      if (!match || !m.reply_to_message) {
        return telegram("sendMessage", {
          chat_id: m.chat.id,
          text: "تعذر ربط التحويل بالمشوار. أرسل مدار الرسالة الأصلية ثم يربطها تلقائياً."
        }, env);
      }
      const result = await publishForwardedTrip(m.chat.id, match[1], m.reply_to_message, env);
      try {
        await telegram("deleteMessage", { chat_id: m.chat.id, message_id: m.message_id }, env);
      } catch {}
      return result;
    }

    if (isAdmin(u.id, env) && t.startsWith("/admin")) {
      const p = t.split(/\s+/);
      if (p[1] === "ai") return adminAiHome(m.chat.id, env);
      if (p[1] === "pending") return adminPending(m.chat.id, Number(p[2] || 0), env);
      if (p[1] === "subscribers") return adminSubscribers(m.chat.id, Number(p[2] || 0), env);
      if (p[1] === "search") return adminSearch(m.chat.id, p.slice(2).join(" "), env);
      return adminHome(m.chat.id, env);
    }

    if (t.startsWith("/start")) {
      const c = await registerCaptain(u, env);
      return telegram("sendMessage", {
        chat_id: m.chat.id,
        text: "ياهلا بك في دليل المشاوير 🚗\n\nرقم اشتراكك: " + (c.public_code || "سيظهر بعد تحديث النظام") + "\n\nنرسل لك طلبات المشاوير الواضحة في مدينتك.\n\nاختر مدينتك للبدء:",
        reply_markup: cityKeyboard()
      }, env);
    }
    if (t === "/help") return telegram("sendMessage", {
      chat_id: m.chat.id,
      text: "الأوامر:\n/start التسجيل\n/city تغيير المدينة\n/status حالة الاشتراك\n/subscribe طلب الاشتراك"
    }, env);
    if (t === "/city") return telegram("sendMessage", { chat_id: m.chat.id, text: "اختر مدينتك:", reply_markup: cityKeyboard() }, env);
    if (t === "/subscribe") return captainSubscribe(m.chat.id, u.id, env);
    if (t === "/status") {
      const c = await getCaptain(u.id, env);
      if (!c) return telegram("sendMessage", { chat_id: m.chat.id, text: "ابدأ أولاً بكتابة /start" }, env);
      const a = await db("subscriptions?captain_id=eq." + c.id + "&select=status,trial_ends_at,ends_at,created_at&order=created_at.desc&limit=1", env);
      const sub = a[0];
      const now = Date.now();
      const active = sub?.status === "trial"
        ? Boolean(sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now)
        : sub?.status === "active" && Boolean(sub.ends_at && new Date(sub.ends_at).getTime() > now);
      const expiry = sub?.status === "trial" ? sub.trial_ends_at : sub?.ends_at;
      const label = active ? (sub.status === "trial" ? "تجربة مجانية فعالة" : "اشتراك فعال") : "انتهت التجربة أو الاشتراك";
      return telegram("sendMessage", {
        chat_id: m.chat.id,
        text: "رقم اشتراكك: " + (c.public_code || "—") + "\nحالة حسابك: " + label +
          (expiry ? "\nتنتهي في: " + new Date(expiry).toLocaleDateString("ar-SA") : "") +
          (active ? "" : "\n\nللاشتراك الشهري (10 ريال) اكتب /subscribe")
      }, env);
    }
    return telegram("sendMessage", { chat_id: m.chat.id, text: "استخدم /start أو /city أو /status أو /subscribe" }, env);
  }

  if (update.callback_query) {
    const q = update.callback_query;
    const data = q.data || "";
    if (data.startsWith("adm:")) {
      if (!isAdmin(q.from?.id, env)) return telegram("answerCallbackQuery", { callback_query_id: q.id, text: "غير مصرح لك." }, env);
      await telegram("answerCallbackQuery", { callback_query_id: q.id }, env);
      if (data === "adm:home") return adminHome(q.message.chat.id, env);
      if (data === "adm:ai") return adminAiHome(q.message.chat.id, env);
      if (data.startsWith("adm:ai:logs:")) return adminAiLogs(q.message.chat.id, Number(data.split(":")[3] || 0), env);
      if (data.startsWith("adm:pending:")) return adminPending(q.message.chat.id, Number(data.split(":")[2] || 0), env);
      if (data.startsWith("adm:subs:")) return adminSubscribers(q.message.chat.id, Number(data.split(":")[2] || 0), env);
      if (data.startsWith("adm:activate:")) return adminActivate(q.message.chat.id, data.slice(13), env);
      return;
    }
    const cityChoice = data.startsWith("city:") ? data.slice(5) : null;
    const city = cityChoice === "all" ? ALL_CITIES : cityChoice;
    if (city && (city === ALL_CITIES || CITIES.includes(city)) && q.message?.chat?.type === "private") {
      const c = await registerCaptain(q.from, env);
      await db("captains?id=eq." + c.id, env, {
        method: "PATCH",
        body: JSON.stringify({ city, onboarding_completed: true, updated_at: new Date().toISOString() })
      });
      await telegram("answerCallbackQuery", { callback_query_id: q.id, text: "تم حفظ مدينتك" }, env);
      const subscriptions = await db(
        "subscriptions?captain_id=eq." + c.id + "&select=status,trial_ends_at,ends_at,created_at&order=created_at.desc&limit=1",
        env
      );
      const sub = subscriptions[0];
      const now = Date.now();
      const subscriptionActive = sub?.status === "trial"
        ? Boolean(sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now)
        : sub?.status === "active" && Boolean(sub.ends_at && new Date(sub.ends_at).getTime() > now);
      const deliveryEnabled = env.DELIVERY_ENABLED === "true" && env.DELIVERY_APPROVED === "true";
      const statusText = !subscriptionActive
        ? "يحتاج اشتراك"
        : deliveryEnabled ? "مفعّل" : "متوقف حالياً للاختبار";
      const messageText = !subscriptionActive
        ? "تم اختيار " + city + " ✅\n\nتم حفظ منطقتك، لكن انتهت التجربة أو الاشتراك.\nحالة استقبال المشاوير: " + statusText +
          "\n\nللاشتراك الشهري (10 ريال)، اكتب /subscribe."
        : "تم اختيار " + city + " ✅\n\nسيصلك المشوار المناسب عند توفر طلب مؤكد واشتراك فعال.\n\nحالة استقبال المشاوير: " + statusText;
      return telegram("sendMessage", {
        chat_id: q.message.chat.id,
        text: messageText
      }, env);
    }
    return telegram("answerCallbackQuery", { callback_query_id: q.id }, env);
  }
}

async function captainSubscribe(chatId, userId, env) {
  const c = await getCaptain(userId, env);
  if (!c) return telegram("sendMessage", { chat_id: chatId, text: "ابدأ أولاً بكتابة /start" }, env);
  const subs = await db("subscriptions?captain_id=eq." + c.id + "&select=id,status,trial_ends_at,ends_at&order=created_at.desc&limit=1", env);
  const sub = subs[0];
  const now = Date.now();
  const active = sub?.status === "trial"
    ? Boolean(sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now)
    : sub?.status === "active" && Boolean(sub.ends_at && new Date(sub.ends_at).getTime() > now);
  if (active) return telegram("sendMessage", { chat_id: chatId, text: "لديك تجربة أو اشتراك فعال حالياً. اكتب /status لمعرفة التفاصيل." }, env);
  const pending = await db("subscription_requests?captain_id=eq." + c.id + "&status=eq.pending&select=id&limit=1", env);
  if (!pending.length) {
    await db("subscription_requests", env, {
      method: "POST",
      body: JSON.stringify([{ captain_id: c.id, subscription_id: sub?.id || null, status: "pending" }])
    });
  }
  return telegram("sendMessage", {
    chat_id: chatId,
    text: "تم تسجيل طلب الاشتراك.\n\nرقم اشتراكك: " + c.public_code + "\nقيمة الاشتراك الشهري: 10 ريال.\n\nتواصل مع مدار لإتمام التحويل. بعد التأكد من وصول المبلغ يتم تفعيل اشتراكك لمدة 30 يوماً.",
    reply_markup: { inline_keyboard: [[{ text: "التواصل مع مدار", url: ADMIN_CONTACT_URL }]] },
    disable_web_page_preview: true
  }, env);
}

async function adminHome(chatId, env) {
  const results = await Promise.all([
    db("captains?select=id&limit=1000", env),
    db("subscriptions?status=eq.active&select=id&limit=1000", env),
    db("subscriptions?status=eq.trial&select=id&limit=1000", env),
    db("subscription_requests?status=eq.pending&select=id&limit=1000", env)
  ]);
  return telegram("sendMessage", {
    chat_id: chatId,
    text: "لوحة إدارة دليل المشاوير\n\nإجمالي الكباتن: " + results[0].length +
      "\nالمشتركون: " + results[1].length + "\nالتجارب: " + results[2].length +
      "\nطلبات الاشتراك: " + results[3].length + "\n\nاختر القسم:",
    reply_markup: { inline_keyboard: [
      [{ text: "طلبات الاشتراك", callback_data: "adm:pending:0" }],
      [{ text: "المشتركون", callback_data: "adm:subs:0" }],
      [{ text: "🤖 مراقبة الذكاء الاصطناعي", callback_data: "adm:ai" }]
    ] }
  }, env);
}

async function checkAiUsageAlerts(env) {
  const budget = Number(env.AI_MONTHLY_BUDGET_USD);
  if (!Number.isFinite(budget) || budget <= 0) return;
  const now = new Date();
  const periodMonth = now.toISOString().slice(0, 7) + "-01";
  const monthStart = periodMonth + "T00:00:00.000Z";
  const rows = await db("ai_review_logs?created_at=gte." + encodeURIComponent(monthStart) +
    "&select=estimated_cost_usd&limit=1000", env);
  if (!rows.some(r => r.estimated_cost_usd !== null && r.estimated_cost_usd !== undefined)) return;
  const monthCost = rows.reduce((sum, r) => sum + (Number(r.estimated_cost_usd) || 0), 0);
  for (const threshold of [70, 85, 95]) {
    if (monthCost < budget * threshold / 100) continue;
    const inserted = await db("ai_usage_alerts?on_conflict=period_month,threshold_percent", env, {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
      body: JSON.stringify([{ period_month: periodMonth, threshold_percent: threshold }])
    });
    if (!inserted.length) continue;
    try {
      await telegram("sendMessage", {
        chat_id: env.ADMIN_TELEGRAM_USER_ID,
        text: "تنبيه استخدام الذكاء الاصطناعي ⚠️\nوصل الاستهلاك التقديري إلى " + threshold +
          "% من ميزانية المراقبة الشهرية.\nالمصروف التقديري: $" + monthCost.toFixed(4) +
          " من $" + budget.toFixed(2) + ".\nهذا تقدير داخلي وليس رصيد المزود أو فاتورة نهائية."
      }, env);
    } catch (error) {
      console.warn("ai_usage_alert_send_failed", String(error?.message || error).slice(0, 140));
    }
  }
}

async function adminAiHome(chatId, env) {
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const currentModel = encodeURIComponent("@cf/zai-org/glm-4.7-flash");
  const rows = await db("ai_review_logs?model_name=eq." + currentModel +
    "&created_at=gte." + encodeURIComponent(since) +
    "&select=ai_status,ai_classification,accepted_by_ai,prompt_tokens,completion_tokens,total_tokens,estimated_cost_usd&order=created_at.desc&limit=1000", env);
  const completed = rows.filter(r => r.ai_status === "completed");
  const requests = rows.length;
  const accepted = completed.filter(r => r.accepted_by_ai === true).length;
  const rejected = completed.filter(r => r.accepted_by_ai === false).length;
  const failed = rows.filter(r => r.ai_status !== "completed").length;
  const tokens = rows.reduce((n, r) => n + (Number(r.total_tokens) || 0), 0);
  const costKnown = rows.some(r => r.estimated_cost_usd !== null && r.estimated_cost_usd !== undefined);
  const cost = rows.reduce((n, r) => n + (Number(r.estimated_cost_usd) || 0), 0);
  const budget = Number(env.AI_MONTHLY_BUDGET_USD);
  const budgetLine = Number.isFinite(budget) && budget > 0
    ? "\nميزانية المراقبة الشهرية: $" + budget.toFixed(2) + " (تقدير وليست رصيد المزود)"
    : "\nميزانية شهرية: غير محددة";
  const costLine = costKnown ? "$" + cost.toFixed(4) : "غير متاح — لم تُضبط أسعار الرموز";
  const balanceLine = "رصيد المزود المتبقي: غير متاح من سجل الاستدعاءات";
  return telegram("sendMessage", {
    chat_id: chatId,
    text: "🤖 مراقبة الذكاء الاصطناعي — آخر 30 يوماً\n\n" +
      "إجمالي الفحوصات المسجلة: " + requests +
      "\nطلبات العملاء: " + accepted +
      "\nالتصنيفات غير المقبولة: " + rejected +
      "\nالأخطاء/المخرجات غير الصالحة: " + failed +
      "\nإجمالي الرموز: " + (tokens || "غير متاح") +
      "\nالتكلفة المحسوبة: " + costLine +
      budgetLine + "\n" + balanceLine +
      "\n\nملاحظة: AI يقرر قبول طلب العميل أو رفض الرسالة قبل إنشاء المشوار. توزيع المشاوير على الكباتن يبقى متوقفاً ما لم تُفعّل إعدادات التسليم المعتمدة.",
    reply_markup: { inline_keyboard: [
      [{ text: "📋 آخر الرسائل وسبب التصنيف", callback_data: "adm:ai:logs:0" }],
      [{ text: "تحديث", callback_data: "adm:ai" }],
      [{ text: "رجوع", callback_data: "adm:home" }]
    ] }
  }, env);
}

async function adminAiLogs(chatId, page, env) {
  page = Math.max(0, page);
  const currentModel = encodeURIComponent("@cf/zai-org/glm-4.7-flash");
  const logs = await db("ai_review_logs?model_name=eq." + currentModel +
    "&select=created_at,message_text,ai_status,ai_classification,accepted_by_ai,reason,confidence,total_tokens,estimated_cost_usd&order=created_at.desc&limit=5&offset=" + (page * 5), env);
  const lines = logs.map((r, i) => {
    const label = r.ai_status === "failed" ? "خطأ" :
      r.ai_status !== "completed" ? "نتيجة غير صالحة" :
      r.ai_classification === "customer_request" ? (r.reason?.startsWith("عميل خارج التغطية") ? "عميل خارج التغطية" : r.accepted_by_ai ? "طلب عميل — قبول AI" : "طلب عميل — غير مكتمل") :
      r.ai_classification === "driver_offer" ? "إعلان كابتن" :
      r.ai_classification === "unrelated" ? "خارج النطاق" : "غير واضح";
    const date = r.created_at ? new Date(r.created_at).toLocaleString("ar-SA") : "—";
    return (page * 5 + i + 1) + ") " + label + "\n" + date +
      "\nالرسالة: " + String(r.message_text || "").slice(0, 350) +
      "\nالسبب: " + (r.reason || "غير متوفر") +
      "\nالثقة: " + (r.confidence === null ? "—" : Math.round(Number(r.confidence) * 100) + "%") +
      " | الرموز: " + (r.total_tokens ?? "غير متاح");
  });
  const nav = [];
  if (page > 0) nav.push({ text: "السابق", callback_data: "adm:ai:logs:" + (page - 1) });
  if (logs.length === 5) nav.push({ text: "التالي", callback_data: "adm:ai:logs:" + (page + 1) });
  const keyboard = [];
  if (nav.length) keyboard.push(nav);
  keyboard.push([{ text: "ملخص الاستخدام", callback_data: "adm:ai" }]);
  keyboard.push([{ text: "رجوع", callback_data: "adm:home" }]);
  return telegram("sendMessage", {
    chat_id: chatId,
    text: logs.length ? "📋 سجل مراجعات AI — صفحة " + (page + 1) + "\n\n" + lines.join("\n\n") :
      "لا توجد نتائج AI مسجلة حتى الآن. لن تظهر إلا الرسائل التي اجتازت الفلتر المحلي بعد نشر التحديث.",
    reply_markup: { inline_keyboard: keyboard },
    disable_web_page_preview: true
  }, env);
}

async function adminPending(chatId, page, env) {
  page = Math.max(0, page);
  const reqs = await db("subscription_requests?status=eq.pending&select=id,captain_id&order=created_at.asc&limit=10&offset=" + (page * 10), env);
  const rows = [];
  for (const r of reqs) {
    const found = await db("captains?id=eq." + r.captain_id + "&select=id,public_code,display_name,telegram_username,city&limit=1", env);
    const c = found[0];
    if (c) rows.push([{ text: ("تفعيل 30 يوماً — " + (c.public_code || "") + " " + (c.display_name || c.telegram_username || "كابتن") + " " + (c.city || "")).slice(0, 60), callback_data: "adm:activate:" + c.id }]);
  }
  const nav = [];
  if (page > 0) nav.push({ text: "السابق", callback_data: "adm:pending:" + (page - 1) });
  if (reqs.length === 10) nav.push({ text: "التالي", callback_data: "adm:pending:" + (page + 1) });
  if (nav.length) rows.push(nav);
  rows.push([{ text: "رجوع", callback_data: "adm:home" }]);
  return telegram("sendMessage", {
    chat_id: chatId,
    text: reqs.length ? "طلبات الاشتراك — صفحة " + (page + 1) + "\nاختر الكابتن بعد التأكد من التحويل:" : "لا توجد طلبات اشتراك معلقة.",
    reply_markup: { inline_keyboard: rows }
  }, env);
}

async function adminSubscribers(chatId, page, env) {
  page = Math.max(0, page);
  const subs = await db("subscriptions?status=eq.active&select=captain_id,ends_at&order=ends_at.desc&limit=10&offset=" + (page * 10), env);
  const lines = [];
  for (const sub of subs) {
    const found = await db("captains?id=eq." + sub.captain_id + "&select=public_code,display_name,telegram_username,city&limit=1", env);
    const c = found[0];
    if (c) lines.push((c.public_code || "—") + " | " + (c.display_name || c.telegram_username || "كابتن") + " | " + (c.city || "—") + " | حتى " + (sub.ends_at ? new Date(sub.ends_at).toLocaleDateString("ar-SA") : "—"));
  }
  const nav = [];
  if (page > 0) nav.push({ text: "السابق", callback_data: "adm:subs:" + (page - 1) });
  if (subs.length === 10) nav.push({ text: "التالي", callback_data: "adm:subs:" + (page + 1) });
  const rows = [];
  if (nav.length) rows.push(nav);
  rows.push([{ text: "رجوع", callback_data: "adm:home" }]);
  return telegram("sendMessage", {
    chat_id: chatId,
    text: lines.length ? "المشتركون — صفحة " + (page + 1) + "\n\n" + lines.join("\n") : "لا يوجد مشتركون نشطون.",
    reply_markup: { inline_keyboard: rows }
  }, env);
}

async function adminSearch(chatId, term, env) {
  if (!term) return telegram("sendMessage", { chat_id: chatId, text: "اكتب: /admin search الاسم أو اسم المستخدم أو رقم الاشتراك" }, env);
  const q = encodeURIComponent("*" + term + "*");
  const matches = await db("captains?or=(display_name.ilike." + q + ",telegram_username.ilike." + q + ",public_code.ilike." + q + ")&select=id,public_code,display_name,telegram_username,city&order=created_at.desc&limit=10", env);
  const rows = [];
  for (const c of matches) {
    rows.push([{ text: ("تفعيل 30 يوماً — " + (c.public_code || "") + " " + (c.display_name || c.telegram_username || "كابتن") + " " + (c.city || "")).slice(0, 60), callback_data: "adm:activate:" + c.id }]);
  }
  rows.push([{ text: "رجوع", callback_data: "adm:home" }]);
  return telegram("sendMessage", {
    chat_id: chatId,
    text: matches.length ? "نتائج البحث. فعّل فقط بعد التأكد من التحويل:" : "لا توجد نتائج مطابقة.",
    reply_markup: { inline_keyboard: rows }
  }, env);
}

async function adminActivate(chatId, captainId, env) {
  if (!/^[0-9a-f-]{36}$/i.test(captainId)) return;
  const found = await db("captains?id=eq." + captainId + "&select=id,telegram_user_id,public_code&limit=1", env);
  const c = found[0];
  if (!c) return telegram("sendMessage", { chat_id: chatId, text: "لم يتم العثور على الكابتن." }, env);
  const subs = await db("subscriptions?captain_id=eq." + c.id + "&select=id&order=created_at.desc&limit=1", env);
  if (!subs[0]) return telegram("sendMessage", { chat_id: chatId, text: "لا يوجد سجل اشتراك." }, env);
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 86400000);
  await db("subscriptions?id=eq." + subs[0].id, env, {
    method: "PATCH",
    body: JSON.stringify({ status: "active", starts_at: now.toISOString(), ends_at: end.toISOString(), payment_confirmed_at: now.toISOString() })
  });
  await db("subscription_requests?captain_id=eq." + c.id + "&status=eq.pending", env, {
    method: "PATCH",
    body: JSON.stringify({ status: "activated", activated_at: now.toISOString(), activated_by: Number(env.ADMIN_TELEGRAM_USER_ID) })
  });
  try {
    await telegram("sendMessage", {
      chat_id: c.telegram_user_id,
      text: "تم تفعيل اشتراكك في دليل المشاوير ✅\nرقم اشتراكك: " + c.public_code + "\nفعال لمدة 30 يوماً حتى " + end.toLocaleDateString("ar-SA")
    }, env);
  } catch (e) { console.error("activation_notice_failed", String(e?.message || e).slice(0, 120)); }
  return telegram("sendMessage", {
    chat_id: chatId,
    text: "تم تفعيل " + c.public_code + " لمدة 30 يوماً. ينتهي في " + end.toLocaleDateString("ar-SA"),
    reply_markup: { inline_keyboard: [[{ text: "لوحة الإدارة", callback_data: "adm:home" }]] }
  }, env);
}

async function notifyExpiredTrials(env) {
  const now = new Date().toISOString();
  const expired = await db("subscriptions?status=eq.trial&trial_ends_at=lt." + encodeURIComponent(now) + "&trial_expiry_notified_at=is.null&select=id,captain_id&limit=100", env);
  for (const sub of expired) {
    const found = await db("captains?id=eq." + sub.captain_id + "&select=telegram_user_id,public_code&limit=1", env);
    const c = found[0];
    if (!c) continue;
    try {
      await telegram("sendMessage", {
        chat_id: c.telegram_user_id,
        text: "انتهت تجربتك المجانية في دليل المشاوير.\nرقم اشتراكك: " + c.public_code + "\nقيمة الاشتراك الشهري 10 ريال.\nللاستمرار، تواصل مع مدار لإتمام التحويل.",
        reply_markup: { inline_keyboard: [[{ text: "التواصل مع مدار", url: ADMIN_CONTACT_URL }]] },
        disable_web_page_preview: true
      }, env);
      await db("subscriptions?id=eq." + sub.id + "&trial_expiry_notified_at=is.null", env, {
        method: "PATCH",
        body: JSON.stringify({ trial_expiry_notified_at: now })
      });
    } catch (e) { console.error("trial_notice_failed", sub.id, String(e?.message || e).slice(0, 120)); }
  }
}

function cityKeyboard() {
  const rows = [[{ text: "📍 " + ALL_CITIES, callback_data: "city:all" }]];
  for (let i = 0; i < CITIES.length; i += 2) {
    rows.push(CITIES.slice(i, i + 2).map(city => ({
      text: city,
      callback_data: `city:${city}`
    })));
  }
  return { inline_keyboard: rows };
}

async function getCaptain(telegramUserId, env) {
  const rows = await db(`captains?telegram_user_id=eq.${telegramUserId}&select=*`, env);
  return rows[0] || null;
}

async function ensureCaptainSubscription(captainId, env) {
  const existing = await db(
    `subscriptions?captain_id=eq.${captainId}&select=id&limit=1`,
    env
  );
  if (existing.length) return;

  // Unique captain_id + ignore-duplicates makes simultaneous /start requests safe.
  await db("subscriptions?on_conflict=captain_id", env, {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: JSON.stringify([{
      captain_id: captainId,
      plan_name: "monthly",
      status: "trial"
    }])
  });
}

async function registerCaptain(user, env) {
  const existing = await getCaptain(user.id, env);
  if (existing) {
    await db(`captains?id=eq.${existing.id}`, env, {
      method: "PATCH",
      body: JSON.stringify({
        telegram_username: user.username || null,
        display_name: [user.first_name, user.last_name].filter(Boolean).join(" ") || null,
        updated_at: new Date().toISOString()
      })
    });
    await ensureCaptainSubscription(existing.id, env);
    return existing;
  }

  const rows = await db("captains?on_conflict=telegram_user_id", env, {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=representation",
    body: JSON.stringify([{
      telegram_user_id: user.id,
      telegram_username: user.username || null,
      display_name: [user.first_name, user.last_name].filter(Boolean).join(" ") || null
    }])
  });
  const captain = rows[0];
  if (!captain) throw new Error("Could not create captain");

  await ensureCaptainSubscription(captain.id, env);
  return captain;
}

async function processTelegramUpdate(update, env) {
  try {
    await handleUpdate(update, env);
    console.log("telegram_update_processed", update?.update_id ?? "unknown");
  } catch (error) {
    console.error(
      "telegram_update_failed",
      update?.update_id ?? "unknown",
      String(error?.message || error).slice(0, 220)
    );
    const chatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id;
    if (chatId && env.TELEGRAM_BOT_TOKEN) {
      try {
        await telegram("sendMessage", {
          chat_id: chatId,
          text: "تعذر إكمال الطلب حالياً. حاول مرة أخرى بعد قليل."
        }, env);
      } catch (sendError) {
        console.error("telegram_update_error_notice_failed", String(sendError?.message || sendError).slice(0, 160));
      }
    }
  }
}