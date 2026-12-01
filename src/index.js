const CITIES = ["الدمام", "الخبر", "الظهران", "القطيف", "سيهات", "صفوى", "رأس تنورة", "الجبيل", "الأحساء"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({ ok: true, service: "Mashwar Plus", status: "ready" });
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
  if (!response.ok) throw new Error(`Supabase error ${response.status}: ${await response.text()}`);
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

async function handleUpdate(update, env) {
  if (update.message) {
    const message = update.message;
    const text = (message.text || "").trim();
    const user = message.from;
    if (!user || user.is_bot) return;

    if (text.startsWith("/start")) {
      await registerCaptain(user, env);
      return telegram("sendMessage", {
        chat_id: message.chat.id,
        text: "ياهلا بك في مشوار بلس 🚗\n\nنوصلك بالمشاوير المناسبة لمنطقتك، ونرسل لك الطلبات التي تتوفر لها وسيلة تواصل مباشرة.\n\nابدأ بتحديد مدينتك:",
        reply_markup: cityKeyboard()
      }, env);
    }

    if (text === "/help") {
      return telegram("sendMessage", {
        chat_id: message.chat.id,
        text: "مشوار بلس يرسل للكابتن طلبات توصيل مناسبة لمدينته عند توفرها.\n\n/start — بدء التسجيل\n/city — تغيير المدينة\n/status — حالة التجربة والاشتراك"
      }, env);
    }

    if (text === "/city") {
      return telegram("sendMessage", {
        chat_id: message.chat.id,
        text: "اختر مدينتك:",
        reply_markup: cityKeyboard()
      }, env);
    }

    if (text === "/status") {
      const captain = await getCaptain(user.id, env);
      if (!captain) return telegram("sendMessage", { chat_id: message.chat.id, text: "ابدأ أولاً بكتابة /start" }, env);
      const subs = await db(`subscriptions?captain_id=eq.${captain.id}&select=status,trial_ends_at,ends_at&order=created_at.desc&limit=1`, env);
      const sub = subs[0];
      const status = sub?.status === "trial" ? "تجربة مجانية" : sub?.status === "active" ? "اشتراك فعال" : "لا يوجد اشتراك فعال";
      const end = sub?.trial_ends_at ? new Date(sub.trial_ends_at).toLocaleDateString("ar-SA") : "";
      return telegram("sendMessage", {
        chat_id: message.chat.id,
        text: `حالة حسابك: ${status}${end ? `\nتنتهي التجربة في: ${end}` : ""}`
      }, env);
    }

    return telegram("sendMessage", {
      chat_id: message.chat.id,
      text: "استخدم الأزرار أو الأوامر /start و /city و /status"
    }, env);
  }

  if (update.callback_query) {
    const q = update.callback_query;
    const user = q.from;
    const city = q.data?.startsWith("city:") ? q.data.slice(5) : null;
    if (city && CITIES.includes(city)) {
      const captain = await registerCaptain(user, env);
      await db(`captains?id=eq.${captain.id}`, env, {
        method: "PATCH",
        body: JSON.stringify({ city, updated_at: new Date().toISOString() })
      });
      await telegram("answerCallbackQuery", { callback_query_id: q.id, text: "تم حفظ مدينتك" }, env);
      return telegram("sendMessage", {
        chat_id: q.message.chat.id,
        text: `تم اختيار ${city} ✅\n\nالخطوة التالية: سنكمل إعداد مناطق عملك قبل تفعيل استقبال المشاوير.\n\nملاحظة: لا توجد مشاوير مرسلة حالياً حتى تكتمل مصادر الإعلانات المصرح بها.`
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
  if (existing) return existing;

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
