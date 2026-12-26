export function buildContactUrl({ username, phone, userId } = {}) {
  const cleanUsername = String(username || "").trim();
  if (/^[A-Za-z0-9_]{5,32}$/.test(cleanUsername)) return "https://t.me/" + cleanUsername;

  const cleanPhone = String(phone || "").replace(/\D/g, "");
  if (/^\d{10,15}$/.test(cleanPhone)) return "https://wa.me/" + cleanPhone;

  // Fallback: open the sender's Telegram profile by ID when Telegram privacy allows it.
  const cleanUserId = String(userId || "").trim();
  if (/^\d{5,15}$/.test(cleanUserId)) return "tg://user?id=" + cleanUserId;

  return null;
}

export function getContactButton(contactUrl) {
  if (typeof contactUrl !== "string") return null;
  if (/^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\/?$/.test(contactUrl)) {
    return { text: "تواصل مع صاحب الطلب", url: contactUrl };
  }
  if (/^https:\/\/wa\.me\/\d{10,15}$/.test(contactUrl)) {
    return { text: "محادثة مباشرة عبر واتساب", url: contactUrl };
  }
  if (/^tg:\/\/user\?id=\d{5,15}$/.test(contactUrl)) {
    return { text: "عرض حساب صاحب المشوار", url: contactUrl };
  }
  return null;
}

export function cleanOutgoingTripText(messageText) {
  const unwantedNote = /(?:^|(?:\r?\n|\\n))\s*تنبيه:\s*وسيلة التواصل غير موجودة في الإعلان؛\s*تفاصيل التواصل يحددها الكابتن عند توفرها\.?(?=$|(?:\r?\n|\\n))/g;
  return String(messageText || "")
    .replace(unwantedNote, "")
    .replace(/(?:\r?\n|\\n){3,}/g, "\n\n")
    .replace(/(?:\r?\n|\\n)+$/g, "")
    .trim();
}

export function inspectForwardedMessage(message = {}) {
  const origin = message.forward_origin || null;
  const legacyUser = message.forward_from || null;
  const text = String(message.text || message.caption || "");
  const phoneMatch = text.match(/(?:^|[^\d])((?:00966|\+?966|0)?[\s().-]*5(?:[\s().-]*\d){8})(?!\d)/);
  let phone = null;
  if (phoneMatch) {
    let digits = phoneMatch[1].replace(/\D/g, "");
    if (digits.startsWith("00966")) digits = digits.slice(2);
    if (digits.startsWith("966") && digits.length === 12 && digits.startsWith("9665")) phone = digits;
    else if (digits.startsWith("05") && digits.length === 10) phone = "966" + digits.slice(1);
    else if (digits.startsWith("5") && digits.length === 9) phone = "966" + digits;
  }

  const sender = origin?.type === "user" ? origin.sender_user : legacyUser;
  const usernameRaw = typeof sender?.username === "string" ? sender.username.trim() : "";
  const username = /^[A-Za-z0-9_]{5,32}$/.test(usernameRaw) ? usernameRaw : null;
  const senderName = sender
    ? [sender.first_name, sender.last_name].filter(Boolean).join(" ") || null
    : origin?.type === "hidden_user"
      ? (origin.sender_user_name || null)
      : origin?.type === "chat"
        ? (origin.sender_chat?.title || null)
        : origin?.type === "channel"
          ? (origin.chat?.title || null)
          : (message.forward_sender_name || null);
  const originType = origin?.type || (legacyUser ? "user" : message.forward_sender_name ? "hidden_user" : "unknown");
  const contactUrl = buildContactUrl({ username, phone, userId: sender?.id });

  return {
    originType,
    senderName,
    username,
    hasSenderUserId: Boolean(sender?.id),
    contactUrl
  };
}
