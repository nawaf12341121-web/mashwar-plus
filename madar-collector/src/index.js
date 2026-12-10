import "dotenv/config";
import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage } from "telegram/events/index.js";
import crypto from "node:crypto";

const required = ["TELEGRAM_API_ID", "TELEGRAM_API_HASH", "TELEGRAM_SESSION", "BOT_TOKEN", "REVIEW_CHAT_ID"];
for (const key of required) {
  if (!process.env[key]) {
    console.error(\`Missing required environment variable: \${key}\`);
    process.exit(1);
  }
}
const apiId = Number(process.env.TELEGRAM_API_ID);
if (!Number.isInteger(apiId) || apiId <= 0) throw new Error("TELEGRAM_API_ID must be numeric.");

const sourceChats = (process.env.SOURCE_CHATS || "").split(",").map(v => v.trim()).filter(Boolean);
if (!sourceChats.length) throw new Error("Set SOURCE_CHATS to authorized group usernames or IDs.");

const client = new TelegramClient(
  new StringSession(process.env.TELEGRAM_SESSION),
  apiId,
  process.env.TELEGRAM_API_HASH,
  { connectionRetries: 5 }
);

const seen = new Set();
const REQUEST_TERMS = /(مطلوب|طلب مشوار|ابي سواق|أبغى سواق|احتاج سواق|توصيل|مشوار|من\s.{2,30}الى|من\s.{2,30}إلى|دوام|مدارس)/i;
const EXCLUDE_TERMS = /(للتنازل|للبيع|للإيجار|مطلوب موظف|وظيفة|عرض خدمات|متوفر لدينا|سواق للتوصيل|مندوب توصيل|إعلان|خصم|عرض خاص)/i;

function clean(value = "") {
  return value.replace(/\s+/g, " ").trim();
}
function looksLikeTripRequest(value) {
  const text = clean(value);
  return text.length >= 18 && text.length <= 3500 &&
    REQUEST_TERMS.test(text) && !EXCLUDE_TERMS.test(text);
}
async function sendForReview(text) {
  const response = await fetch(\`https://api.telegram.org/bot\${process.env.BOT_TOKEN}/sendMessage\`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: process.env.REVIEW_CHAT_ID,
      text,
      disable_web_page_preview: true
    })
  });
  const result = await response.json();
  if (!result.ok) throw new Error(result.description || "Telegram Bot API send failed");
}

await client.start({
  phoneNumber: async () => { throw new Error("A valid TELEGRAM_SESSION is required; interactive login is not supported on Railway."); },
  password: async () => { throw new Error("A valid TELEGRAM_SESSION is required."); },
  phoneCode: async () => { throw new Error("A valid TELEGRAM_SESSION is required."); },
  onError: err => console.error("Telegram login error:", err?.message || err)
});

console.log("Madar collector connected. Monitoring configured groups only.");
console.log("Configured source groups:", sourceChats.length);

client.addEventHandler(async event => {
  try {
    const message = event.message;
    const body = clean(message.message || "");
    if (!looksLikeTripRequest(body)) return;

    const chat = await message.getChat();
    const source = chat?.username ? \`@\${chat.username}\` : (chat?.title || "مجموعة تيليجرام");
    const digest = crypto.createHash("sha256")
      .update(\`\${message.chatId}:\${message.id}:\${body}\`).digest("hex");
    if (seen.has(digest)) return;
    seen.add(digest);
    if (seen.size > 5000) seen.clear();

    const date = message.date
      ? new Date(message.date * 1000).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })
      : "غير معروف";
    const output = [
      "🔎 طلب مشوار محتمل — مراجعة يدوية",
      \`المصدر: \${source}\`,
      \`التاريخ: \${date}\`,
      "",
      body,
      "",
      "— لم يُرسل إلى الكباتن؛ بانتظار المراجعة."
    ].join("\n");
    await sendForReview(output);
    console.log("Candidate sent for manual review:", source, message.id);
  } catch (error) {
    console.error("Message processing failed:", error?.message || error);
  }
}, new NewMessage({ chats: sourceChats }));

process.on("SIGINT", async () => { await client.disconnect(); process.exit(0); });
process.on("SIGTERM", async () => { await client.disconnect(); process.exit(0); });
