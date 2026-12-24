export function buildContactUrl({ username, phone, userId } = {}) {
  const cleanUsername = String(username || "").trim();
  if (/^[A-Za-z0-9_]{5,32}$/.test(cleanUsername)) return "https://t.me/" + cleanUsername;

  const cleanPhone = String(phone || "").replace(/\D/g, "");
  if (/^\d{10,15}$/.test(cleanPhone)) return "https://wa.me/" + cleanPhone;

  const cleanUserId = String(userId || "").trim();
  if (/^\d{1,20}$/.test(cleanUserId)) return "tg://user?id=" + cleanUserId;

  return null;
}

export function getContactButton(contactUrl) {
  if (typeof contactUrl !== "string") return null;
  if (/^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\/?$/.test(contactUrl)) {
    return { text: "تواصل مع صاحب الطلب", url: contactUrl };
  }
  if (/^tg:\/\/user\?id=\d{1,20}$/.test(contactUrl)) {
    return { text: "تواصل مع صاحب الطلب", url: contactUrl };
  }
  if (/^https:\/\/wa\.me\/\d{10,15}$/.test(contactUrl)) {
    return { text: "تواصل عبر واتساب", url: contactUrl };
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
