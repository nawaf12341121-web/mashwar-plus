const CITIES = ["الدمام", "الخبر", "الظهران", "القطيف", "سيهات", "صفوى", "رأس تنورة", "الجبيل", "الأحساء"];
const AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({ ok: true, service: "Mashwar Plus", status: "ready", delivery_enabled: env.DELIVERY_ENABLED === "true" });
    }

    if (request.method === "POST" && url.pathname === "/internal/ingest-trip") {
      if (!env.SUPABASE_SERVICE_ROLE_KEY || request.headers.get("X-Madar-Ingest-Secret") !== env.SUPABASE_SERVICE_ROLE_KEY) {
        return new Response("Unauthorized", { status: 401 });
      }
      try {
        const candidate = await request.json();
        const result = await reviewAndStoreTrip(candidate, env);
        return json(result, 200);
      } catch (error) {
        console.error("ingest_trip_failed", error?.message || "unknown");
        return json({ accepted: false, error: "processing_failed" }, 503);
      }
    }

    if (request.method === "POST" && url.pathname === "/telegram/webhook") {
      if (env.WEBHOOK_SECRET) {
        const supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
        if (supplied !== env.WEBHOOK_SECRET) return new Response("Unauthorized", { status: 401 });
      }
      const update = await request.json();
      await handleUpdate(update, env);
      return new Response("ok");
    }

    return new Response("Not found", { status: 404 });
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

async function db(path, env, options = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing Supabase Worker secrets");
  }
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
      prefer: options.prefer || "return=representation",
      ...(options.headers || {})
    }
  });
  if (!response.ok) throw new Error(`Supabase error ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

function validCandidate(c) {
  if (!c || typeof c !== "object") return false;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(c.source_id || ""))) return false;
  if (!/^-?\d+$/.test(String(c.telegram_chat_id || ""))) return false;
  if (!/^\d+$/.test(String(c.telegram_message_id || ""))) return false;
  if (!/^\d+$/.test(String(c.sender_telegram_user_id || ""))) return false;
  if (!/^[A-Za-z0-9_]{5,32}$/.test(String(c.sender_username || ""))) return false;
  if (typeof c.message_text !== "string" || !c.message_text.trim() || c.message_text.length > 10000) return false;
  return true;
}

async function classifyCandidate(messageText, env) {
  if (!env.AI || typeof env.AI.run !== "function") throw new Error("Workers AI binding is missing");
  const schema = {
    type: "object",
    properties: {
      is_clear_customer_request: { type: "boolean" },
      is_driver_or_service_ad: { type: "boolean" },
      confidence: { type: "number" },
      from_city: { type: ["string", "null"] },
      from_area: { type: ["string", "null"] },
      to_city: { type: ["string", "null"] },
      to_area: { type: ["string", "null"] },
      trip_type: { type: "string", enum: ["within_city", "between_cities", "monthly", "daily", "unknown"] }
    },
    required: ["is_clear_customer_request", "is_driver_or_service_ad", "confidence", "from_city", "from_area", "to_city", "to_area", "trip_type"],
    additionalProperties: false
  };
  const result = await env.AI.run(AI_MODEL, {
    messages: [
      {
        role: "system",
        content: "أنت مصنّف صارم لرسائل مجموعات تيليجرام في السعودية. صنّف الرسالة فقط. اقبل فقط طلب عميل واضح ومؤكد يريد مشواراً أو توصيلاً لنفسه أو لشخص آخر. ارفض إعلان السائق أو المندوب أو عرض الخدمة، والرسائل العامة، والأسئلة المبهمة، والمزاح، والرسائل المنقولة التي لا يظهر منها طلب حقيقي. لا تستنتج معلومات غير مكتوبة. استخرج المدن والأحياء المذكورة فقط. المدن المدعومة حالياً: الدمام، الخبر، الظهران، القطيف، سيهات، صفوى، رأس تنورة، الجبيل، الأحساء. إذا لم يكن الطلب واضحاً أو تعذر تحديد مدينة الانطلاق والوصول، اجعل is_clear_customer_request=false. إذا كانت الرسالة عرض خدمة اجعل is_driver_or_service_ad=true. confidence من 0 إلى 1. أعد JSON فقط."
      },
      { role: "user", content: messageText }
    ],
    response_format: {
      type: "json_schema",
      json_schema: schema
    }
  });
  let value = result?.response ?? result?.result?.response ?? result;
  if (typeof value === "string") {
    const cleaned = value.trim().replace(/^\u0060\u0060\u0060(?:json)?/i, "").replace(/\u0060\u0060\u0060$/i, "").trim();
    value = JSON.parse(cleaned);
  }
  if (!value || typeof value !== "object") throw new Error("AI returned an invalid response");
  return value;
}

async function reviewAndStoreTrip(candidate, env) {
  if (!validCandidate(candidate)) return { accepted: false, reason: "invalid_candidate" };

  const source = await db(
    `sources?id=eq.${encodeURIComponent(candidate.source_id)}&is_enabled=eq.true&permission_status=eq.approved&select=id,telegram_chat_id&limit=1`,
    env
  );
  if (!source.length || String(source[0].telegram_chat_id) !== String(candidate.telegram_chat_id)) {
    return { accepted: false, reason: "source_not_approved_or_chat_mismatch" };
  }

  const username = String(candidate.sender_username);
  const contactUrl = `https://t.me/${username}`;
  const review = await classifyCandidate(candidate.message_text, env);
  const confidence = Number(review.confidence);

  if (
    review.is_clear_customer_request !== true ||
    review.is_driver_or_service_ad !== false ||
    !Number.isFinite(confidence) ||
    confidence < 0.9 ||
    !CITIES.includes(review.from_city) ||
    !CITIES.includes(review.to_city)
  ) {
    return { accepted: false, reason: "not_a_clear_confirmed_trip" };
  }

  const incoming = await db("incoming_messages?on_conflict=telegram_chat_id,telegram_message_id", env, {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=representation",
    body: JSON.stringify([{
      source_id: candidate.source_id,
      telegram_message_id: candidate.telegram_message_id,
      telegram_chat_id: candidate.telegram_chat_id,
      sender_telegram_user_id: candidate.sender_telegram_user_id,
      sender_username: username,
      message_text: candidate.message_text,
      message_date: candidate.message_date || null,
      classification: "trip",
      processing_status: "processed"
    }])
  });

  let incomingId = incoming[0]?.id;
  if (!incomingId) {
    const existing = await db(
      `incoming_messages?telegram_chat_id=eq.${candidate.telegram_chat_id}&telegram_message_id=eq.${candidate.telegram_message_id}&select=id&limit=1`,
      env
    );
    incomingId = existing[0]?.id;
  }
  if (!incomingId) throw new Error("Could not resolve stored incoming message");

  await db("trips?on_conflict=incoming_message_id", env, {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: JSON.stringify([{
      incoming_message_id: incomingId,
      message_text: candidate.message_text,
      from_city: review.from_city,
      from_area: review.from_area || null,
      to_city: review.to_city,
      to_area: review.to_area || null,
      trip_type: review.trip_type || "unknown",
      contact_user_id: candidate.sender_telegram_user_id,
      contact_username: username,
      contact_url: contactUrl,
      contact_available: true,
      status: "active"
    }])
  });

  const trips = await db(`trips?incoming_message_id=eq.${incomingId}&select=id,from_city,to_city,trip_type,contact_url&limit=1`, env);
  if (!trips[0]) throw new Error("Trip row was not created");
  const deliveryEnabled = env.DELIVERY_ENABLED === "true" && env.DELIVERY_APPROVED === "true";
  if (deliveryEnabled) await deliverTrip(trips[0], candidate.message_text, env);
  return { accepted: true, trip_id: trips[0].id, delivery_enabled: deliveryEnabled };
}

async function deliverTrip(trip, messageText, env) {
  const captains = await db(
    `captains?city=eq.${encodeURIComponent(trip.from_city)}&is_active=eq.true&select=id,telegram_user_id`,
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

  const text = `🚘 طلب مشوار جديد

${messageText}

📍 من: ${trip.from_city}
📍 إلى: ${trip.to_city}

للتواصل المباشر مع صاحب الطلب:`;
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
      const sent = await telegram("sendMessage", {
        chat_id: captain.telegram_user_id,
        text,
        reply_markup: {
          inline_keyboard: [[{ text: "تواصل مع صاحب الطلب", url: trip.contact_url }]]
        },
        disable_web_page_preview: true
      }, env);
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

async function handleUpdate(update, env) {
  if (update.message) {
    const message = update.message;
    const text = (message.text || "").trim();
    const user = message.from;
    if (!user || user.is_bot || message.chat?.type !== "private") return;

    if (text.startsWith("/start")) {
      await registerCaptain(user, env);
      return telegram("sendMessage", {
        chat_id: message.chat.id,
        text: "ياهلا بك في دليل المشاوير 🚗\n\nنرسل لك طلبات المشاوير الواضحة في مدينتك، مع رابط التواصل المباشر بصاحب الطلب.\n\nاختر مدينتك للبدء:",
        reply_markup: cityKeyboard()
      }, env);
    }

    if (text === "/help") {
      return telegram("sendMessage", {
        chat_id: message.chat.id,
        text: "دليل المشاوير يرسل طلبات العملاء الواضحة للكباتن أصحاب الاشتراك أو التجربة الفعالة.\n\n/start — التسجيل\n/city — تغيير المدينة\n/status — حالة الاشتراك"
      }, env);
    }

    if (text === "/city") {
      return telegram("sendMessage", { chat_id: message.chat.id, text: "اختر مدينتك:", reply_markup: cityKeyboard() }, env);
    }

    if (text === "/status") {
      const captain = await getCaptain(user.id, env);
      if (!captain) return telegram("sendMessage", { chat_id: message.chat.id, text: "ابدأ أولاً بكتابة /start" }, env);
      const subs = await db(`subscriptions?captain_id=eq.${captain.id}&select=status,trial_ends_at,ends_at,created_at&order=created_at.desc&limit=1`, env);
      const sub = subs[0];
      const now = Date.now();
      const active = sub?.status === "trial"
        ? Boolean(sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now)
        : sub?.status === "active" && Boolean(sub.ends_at && new Date(sub.ends_at).getTime() > now);
      const label = active ? (sub.status === "trial" ? "تجربة مجانية فعالة" : "اشتراك فعال") : "لا يوجد اشتراك فعال";
      const expiry = sub?.status === "trial" ? sub.trial_ends_at : sub?.ends_at;
      const date = expiry ? new Date(expiry).toLocaleDateString("ar-SA") : "";
      return telegram("sendMessage", {
        chat_id: message.chat.id,
        text: `حالة حسابك: ${label}${date ? `\nتنتهي في: ${date}` : ""}`
      }, env);
    }

    return telegram("sendMessage", {
      chat_id: message.chat.id,
      text: "استخدم الأوامر /start و /city و /status"
    }, env);
  }

  if (update.callback_query) {
    const q = update.callback_query;
    const user = q.from;
    const city = q.data?.startsWith("city:") ? q.data.slice(5) : null;
    if (city && CITIES.includes(city) && q.message?.chat?.type === "private") {
      const captain = await registerCaptain(user, env);
      await db(`captains?id=eq.${captain.id}`, env, {
        method: "PATCH",
        body: JSON.stringify({
          city,
          onboarding_completed: true,
          updated_at: new Date().toISOString()
        })
      });
      await telegram("answerCallbackQuery", { callback_query_id: q.id, text: "تم حفظ مدينتك" }, env);
      return telegram("sendMessage", {
        chat_id: q.message.chat.id,
        text: `تم اختيار ${city} ✅\n\nسيصلك المشوار المناسب عند توفر طلب مؤكد واشتراك فعال.\n\nحالة استقبال المشاوير: ${env.DELIVERY_ENABLED === "true" ? "مفعّل" : "متوقف حالياً للاختبار"}`
      }, env);
    }
    return telegram("answerCallbackQuery", { callback_query_id: q.id }, env);
  }
}

function cityKeyboard() {
  const rows = [];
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

  await db("subscriptions", env, {
    method: "POST",
    body: JSON.stringify([{
      captain_id: captain.id,
      plan_name: "monthly",
      status: "trial"
    }])
  });
  return captain;
}
