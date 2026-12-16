import { existsSync, readFileSync } from "node:fs";

function loadLocalEnv() {
  // Railway injects environment variables directly; .env is optional outside local development.
  if (!existsSync(".env")) return;
  const content = readFileSync(".env", "utf8");
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadLocalEnv();
import http from "node:http";
import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";
import { NewMessage } from "teleproto/events";

const required = ["TG_API_ID", "TG_API_HASH", "TG_SESSION", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "MADAR_INGEST_URL"];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const apiId = Number(process.env.TG_API_ID);
if (!Number.isSafeInteger(apiId) || apiId <= 0) throw new Error("TG_API_ID must be a positive integer");

const configuredSupabaseUrl = new URL(process.env.SUPABASE_URL);
const supabaseUrl = `${configuredSupabaseUrl.protocol}//${configuredSupabaseUrl.host}`;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const refreshMs = Math.max(30_000, Number(process.env.SOURCE_REFRESH_MS || 60_000));
const maxChars = Math.max(500, Math.min(20_000, Number(process.env.MAX_MESSAGE_CHARS || 10_000)));

let approvedSources = new Map();
let pendingSources = new Map();
let ready = false;
let shuttingDown = false;

const client = new TelegramClient(
  new StringSession(process.env.TG_SESSION),
  apiId,
  process.env.TG_API_HASH,
  { connectionRetries: 5, requestRetries: 3 }
);

function log(event, details = {}) {
  // Never log message text, API credentials, or the Telegram session.
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }));
}

async function supabase(path, options = {}) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      // Supabase sb_secret_* keys are API keys, not JWTs: send apikey only.
      apikey: serviceKey,
      "content-type": "application/json",
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Supabase REST ${response.status}: ${body.slice(0, 300)}`);
  }
  return response.status === 204 ? null : response.json().catch(() => null);
}

async function discoverPublicGroups() {
  const dialogs = await client.getDialogs({ limit: 500 });
  let discovered = 0;
  for (const dialog of dialogs || []) {
    const entity = dialog.entity;
    // Only public supergroups: do not import private chats, DMs, or broadcast channels.
    if (!entity || entity.megagroup !== true || !entity.username) continue;
    const chatId = String(dialog.id ?? "");
    if (!chatId) continue;
    await supabase("sources?on_conflict=telegram_chat_id", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify([{
        source_name: dialog.title || entity.title || entity.username,
        telegram_chat_id: chatId,
        telegram_chat_username: entity.username,
        source_type: "telegram_group",
        city: null,
        // Newly discovered groups are never auto-approved. Admin approval is required.
        is_enabled: false,
        permission_status: "pending"
      }])
    });
    discovered += 1;
  }
  log("public_groups_discovered", { public_supergroups_seen: discovered });
}

async function refreshSources() {
  const rows = await supabase(
    "sources?select=id,telegram_chat_id,source_name,is_enabled,permission_status&or=(and(is_enabled.eq.true,permission_status.eq.approved),and(is_enabled.eq.false,permission_status.eq.pending))"
  );
  const next = new Map();
  const pending = new Map();
  for (const row of rows || []) {
    if (row.telegram_chat_id === null || row.telegram_chat_id === undefined) continue;
    const chatId = String(row.telegram_chat_id);
    if (row.is_enabled === true && row.permission_status === "approved") next.set(chatId, row.id);
    else if (row.is_enabled === false && row.permission_status === "pending") pending.set(chatId, row.source_name || "pending");
  }
  approvedSources = next;
  pendingSources = pending;
  log("sources_refreshed", {
    approved_enabled_sources: approvedSources.size,
    pending_sources_available_for_presence_check: pendingSources.size
  });
}

function toIsoDate(unixSeconds) {
  if (!unixSeconds) return null;
  const date = new Date(Number(unixSeconds) * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// Broad candidate filter: do not require a perfectly phrased customer request here.
// Telegram group posts are informal; the Worker performs the stricter final classification.
const TRIP_CANDIDATE_HINT = /(مشوار|مشاوير|توصيل|سواق|سائق|سايق|يوصل|توصل|مواصلات|سيارة|سياره|نقل|دوام|مدرسة|مدرسه|جامعة|جامعه|مطلوب|احتاج|أحتاج|ابي|أبي|ابغى|أبغى|محتاج|محتاجه|من\s.{2,80}\s(?:إلى|الى|لل|ل)\s.{2,80})/i;


// Independent sales-ad detector for Haraj Al Sharqia. This does not affect trip classification.
function classifySaleAd(messageText) {
  const text = String(messageText || "").replace(/\\s+/g, " ").trim();
  if (!text || text.length < 8) return { accepted: false, category: null };
  const explicitSale = /(?:للبيع|معروض(?:ة)?\\s+للبيع|أعرض\\s+للبيع|اعلان\\s+بيع|إعلان\\s+بيع|للتنازل)/i.test(text);
  if (!explicitSale) return { accepted: false, category: null };
  // Avoid capturing service-provider ads as goods listings.
  if (/(?:سائق|سواق|توصيل|مشاوير|نقل\\s+ركاب|صيانة|تركيب|تنظيف|خدمات)/i.test(text)
      && !/(?:سيارة|سياره|سيارات|عقار|شقة|شقه|أرض|ارض|أثاث|اثاث|جوال|آيفون|ايفون|لابتوب)/i.test(text)) {
    return { accepted: false, category: null };
  }
  let category = "other";
  if (/(?:سيارة|سياره|سيارات|مركبة|مركبه|دباب|شاحنة|شاحنه)/i.test(text)) category = "vehicles";
  else if (/(?:عقار|شقة|شقه|فيلا|أرض|ارض|دور للبيع|عمارة|عماره)/i.test(text)) category = "real_estate";
  else if (/(?:أثاث|اثاث|كنب|غرفة نوم|غرفه نوم|طاولة|طاوله|دولاب)/i.test(text)) category = "furniture";
  else if (/(?:جوال|آيفون|ايفون|سامسونج|لابتوب|كمبيوتر|آيباد|ايباد|شاشة|شاشه|تلفزيون)/i.test(text)) category = "electronics";
  return { accepted: true, category };
}
\nfunction classifyTripRequest(messageText) {
  const text = String(messageText || "").replace(/\s+/g, " ").trim();
  if (!text) return { accepted: false, reason: "empty" };
  if (text.length < 6) return { accepted: false, reason: "too_short" };
  if (TRIP_CANDIDATE_HINT.test(text)) {
    return { accepted: true, reason: "broad_trip_candidate" };
  }
  return { accepted: false, reason: "no_trip_candidate_signal" };
}

// Resolve the sender from Telegram's structured fromId peer, never from message.id.
// Anonymous/channel-signed posts and unresolved identities are rejected (fail closed).
async function resolveMessageSender(message) {
  const fromPeer = message?.fromId;
  if (!fromPeer || fromPeer.className !== "PeerUser" || !fromPeer.userId) {
    return { ok: false, reason: "sender_is_not_a_direct_user_peer" };
  }

  const peerUserId = fromPeer.userId.toString();
  const exposedSenderId = message.senderId?.toString?.() ?? null;
  if (exposedSenderId && exposedSenderId !== peerUserId) {
    return { ok: false, reason: "sender_id_peer_mismatch" };
  }

  let sender = null;
  // Message.getSender() can resolve the sender from the users bundled with
  // the incoming group update, even when the session entity cache lacks access_hash.
  try {
    if (typeof message.getSender === "function") {
      sender = await message.getSender();
    }
  } catch {
    sender = null;
  }
  if (!sender) {
    try {
      sender = await client.getEntity(fromPeer);
    } catch {
      return { ok: false, reason: "sender_entity_unresolved" };
    }
  }

  if (!sender || sender.className !== "User" || !sender.id) {
    return { ok: false, reason: "sender_entity_is_not_user" };
  }

  const resolvedUserId = sender.id.toString();
  if (resolvedUserId !== peerUserId) {
    return { ok: false, reason: "resolved_sender_id_mismatch" };
  }

  const rawUsername = typeof sender.username === "string" ? sender.username.trim() : "";
  const username = /^[A-Za-z0-9_]{5,32}$/.test(rawUsername) ? rawUsername : null;

  return {
    ok: true,
    userId: resolvedUserId,
    username
  };
}

async function saveIncomingMessage(event) {
  const message = event.message;
  const text = String(message?.message || "");
  if (!text.trim()) return;

  const eventChatId = event.chatId?.toString?.() ?? null;
  const messageChatId = message.chatId?.toString?.() ?? null;
  if (eventChatId && messageChatId && eventChatId !== messageChatId) {
    log("message_ignored_identity_check", {
      reason: "chat_id_mismatch",
      message_id: Number(message.id) || null
    });
    return;
  }
  const chatId = eventChatId || messageChatId;
  if (!chatId) {
    log("message_ignored_identity_check", {
      reason: "chat_id_missing",
      message_id: Number(message.id) || null
    });
    return;
  }

  const sourceId = approvedSources.get(chatId);
  if (!sourceId) return;

  const messageId = Number(message.id);
  if (!Number.isSafeInteger(messageId) || messageId <= 0) return;


  // Save sale listings to a separate Haraj queue. Trip collection continues unchanged.
  const saleClassification = classifySaleAd(text);
  if (saleClassification.accepted && process.env.HARAJ_INGEST_ENABLED !== "false") {
    const saleSender = await resolveMessageSender(message);
    if (saleSender.ok) {
      await supabase("haraj_ad_candidates?on_conflict=telegram_chat_id,telegram_message_id", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify([{
          source_id: sourceId,
          telegram_message_id: messageId,
          telegram_chat_id: chatId,
          sender_telegram_user_id: saleSender.userId,
          sender_username: saleSender.username || null,
          message_text: text,
          message_date: toIsoDate(message.date),
          detected_category: saleClassification.category,
          status: "pending",
          publication_permission: false
        }])
      });
      log("haraj_sale_candidate_saved", {
        chat_id: chatId,
        message_id: messageId,
        category: saleClassification.category
      });
    } else {
      log("haraj_sale_candidate_skipped_identity_check", {
        chat_id: chatId,
        message_id: messageId,
        reason: saleSender.reason
      });
    }
  }
\n  const classification = classifyTripRequest(text);
  if (!classification.accepted) {
    log("message_ignored_by_filter", {
      chat_id: chatId,
      message_id: messageId,
      reason: classification.reason
    });
    return;
  }

  const sender = await resolveMessageSender(message);
  if (!sender.ok) {
    log("message_ignored_identity_check", {
      chat_id: chatId,
      message_id: messageId,
      reason: sender.reason
    });
    return;
  }

  // Persist every verified candidate before attempting the Worker review.
  // This durable outbox prevents transient Worker/AI/DB errors from losing messages.
  if (process.env.MADAR_INGEST_ENABLED !== "true") {
    log("candidate_forwarding_disabled_until_worker_deploy", { chat_id: chatId, message_id: messageId });
    return;
  }

  const candidate = {
    source_id: sourceId,
    telegram_message_id: messageId,
    telegram_chat_id: chatId,
    sender_telegram_user_id: sender.userId,
    sender_username: sender.username || "",
    message_text: text,
    message_date: toIsoDate(message.date)
  };

  const queued = await enqueueCandidate(candidate);
  log("candidate_saved_to_durable_queue", {
    chat_id: chatId,
    message_id: messageId,
    queue_status: queued.status
  });
  await processPendingQueue();
}

async function enqueueCandidate(candidate) {
  const inserted = await supabase("ingest_queue?on_conflict=telegram_chat_id,telegram_message_id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify([candidate])
  });
  let row = inserted?.[0];
  if (!row) {
    const existing = await supabase(
      `ingest_queue?telegram_chat_id=eq.${encodeURIComponent(candidate.telegram_chat_id)}&telegram_message_id=eq.${encodeURIComponent(candidate.telegram_message_id)}&select=id,status,attempts,next_attempt_at&limit=1`
    );
    row = existing?.[0];
  }
  if (!row) throw new Error("Could not persist candidate in ingest queue");
  return row;
}

async function cleanupExpiredRawMessages() {
  try {
    const result = await supabase("rpc/cleanup_expired_ingest_data", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({})
    });
    const row = Array.isArray(result) ? result[0] : result;
    log("expired_raw_messages_cleaned", {
      deleted_queue: Number(row?.deleted_queue || 0),
      deleted_unlinked_messages: Number(row?.deleted_unlinked_messages || 0),
      retained_published_trip_messages: true
    });
  } catch (error) {
    log("raw_message_cleanup_failed", {
      error: String(error?.message || error).slice(0, 240)
    });
  }
}

let queueProcessing = false;

async function processPendingQueue() {
  if (queueProcessing || shuttingDown) return;
  queueProcessing = true;
  try {
    const due = await supabase(
      `ingest_queue?status=eq.pending&next_attempt_at=lte.${encodeURIComponent(new Date().toISOString())}&select=id,source_id,telegram_message_id,telegram_chat_id,sender_telegram_user_id,sender_username,message_text,message_date,attempts&order=created_at.desc&limit=10`
    );
    for (const row of due || []) {
      await processQueueRow(row);
    }
  } catch (error) {
    log("queue_poll_failed", { error: String(error?.message || error).slice(0, 240) });
  } finally {
    queueProcessing = false;
  }
}

async function processQueueRow(candidate) {
  const messageTimestamp = Date.parse(candidate.message_date || "");
  const maxAgeMs = 2 * 60 * 60 * 1000; // Do not deliver group requests more than 2 hours after they were posted.
  if (Number.isFinite(messageTimestamp) && Date.now() - messageTimestamp > maxAgeMs) {
    await supabase(`ingest_queue?id=eq.${encodeURIComponent(candidate.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "failed",
        message_text: "",
        sender_username: null,
        last_error: "Skipped: original Telegram message is older than 2 hours"
      })
    });
    log("candidate_skipped_stale", {
      chat_id: candidate.telegram_chat_id,
      message_id: candidate.telegram_message_id,
      age_minutes: Math.floor((Date.now() - messageTimestamp) / 60_000)
    });
    return;
  }

  try {
    const response = await fetch(process.env.MADAR_INGEST_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Madar-Ingest-Secret": serviceKey
      },
      body: JSON.stringify(candidate),
      signal: AbortSignal.timeout(20_000)
    });
    const body = await response.text();
    let result = {};
    try { result = body ? JSON.parse(body) : {}; } catch {}

    if (response.ok && result.accepted === true) {
      await supabase(`ingest_queue?id=eq.${encodeURIComponent(candidate.id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "processed",
          processed_at: new Date().toISOString(),
          message_text: "",
          sender_username: null,
          last_error: null
        })
      });
      log("candidate_accepted", {
        chat_id: candidate.telegram_chat_id,
        message_id: candidate.telegram_message_id,
        trip_id: result.trip_id || null,
        delivery_enabled: result.delivery_enabled === true
      });
      return;
    }

    // HTTP 200 only means the Worker handled the request; it does NOT mean
    // the message became a trip. Keep the rejection reason for diagnosis.
    if (response.ok && result.accepted === false) {
      const rejectionReason = String(result.reason || "unspecified_worker_rejection").slice(0, 180);
      await supabase(`ingest_queue?id=eq.${encodeURIComponent(candidate.id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "failed",
          processed_at: new Date().toISOString(),
          message_text: "",
          sender_username: null,
          last_error: `Worker rejected candidate: ${rejectionReason}`
        })
      });
      log("candidate_rejected", {
        chat_id: candidate.telegram_chat_id,
        message_id: candidate.telegram_message_id,
        reason: rejectionReason
      });
      return;
    }

    if (response.ok) {
      const errorText = "Worker returned HTTP 200 without a valid accepted boolean";
      await supabase(`ingest_queue?id=eq.${encodeURIComponent(candidate.id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "failed",
          processed_at: new Date().toISOString(),
          message_text: "",
          sender_username: null,
          last_error: errorText
        })
      });
      log("candidate_worker_response_invalid", {
        chat_id: candidate.telegram_chat_id,
        message_id: candidate.telegram_message_id
      });
      return;
    }

    const errorText = `HTTP ${response.status}: ${body.slice(0, 240)}`;
    if (response.status >= 500 || response.status === 429) {
      const attempts = Number(candidate.attempts || 0) + 1;
      const delayMs = Math.min(15 * 60_000, 5_000 * (2 ** Math.min(attempts, 8)));
      await supabase(`ingest_queue?id=eq.${encodeURIComponent(candidate.id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          attempts,
          next_attempt_at: new Date(Date.now() + delayMs).toISOString(),
          last_error: errorText
        })
      });
      log("candidate_review_retry_scheduled", {
        chat_id: candidate.telegram_chat_id,
        message_id: candidate.telegram_message_id,
        status: response.status,
        attempts,
        retry_in_ms: delayMs
      });
      return;
    }

    await supabase(`ingest_queue?id=eq.${encodeURIComponent(candidate.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ status: "failed", attempts: Number(candidate.attempts || 0) + 1, last_error: errorText })
    });
    log("candidate_review_permanently_failed", {
      chat_id: candidate.telegram_chat_id,
      message_id: candidate.telegram_message_id,
      status: response.status
    });
  } catch (error) {
    const attempts = Number(candidate.attempts || 0) + 1;
    const delayMs = Math.min(15 * 60_000, 5_000 * (2 ** Math.min(attempts, 8)));
    await supabase(`ingest_queue?id=eq.${encodeURIComponent(candidate.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        attempts,
        next_attempt_at: new Date(Date.now() + delayMs).toISOString(),
        last_error: String(error?.message || error).slice(0, 240)
      })
    });
    log("candidate_review_retry_scheduled", {
      chat_id: candidate.telegram_chat_id,
      message_id: candidate.telegram_message_id,
      attempts,
      retry_in_ms: delayMs,
      reason: "network_or_processing_error"
    });
  }
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/health")) {
    const body = JSON.stringify({
      ok: true,
      service: "madar-collector",
      telegram_connected: ready,
      approved_sources: approvedSources.size
    });
    res.writeHead(ready ? 200 : 503, { "content-type": "application/json; charset=utf-8" });
    res.end(body);
    return;
  }
  res.writeHead(404);
  res.end("Not found");
});

const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => log("health_server_started", { port }));

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  ready = false;
  log("shutdown", { signal });
  server.close();
  try { await client.disconnect(); } catch {}
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

async function main() {
  const authorized = await (async () => {
    await client.connect();
    return client.checkAuthorization();
  })();
  if (!authorized) {
    throw new Error("Telegram session is not authorized. Generate a session for the Madar account and set TG_SESSION.");
  }

  await discoverPublicGroups();
  await refreshSources();

  client.addEventHandler(async (event) => {
    try {
      const chatId = event.chatId?.toString?.() ?? event.message?.chatId?.toString?.();
      if (chatId && pendingSources.has(String(chatId))) {
        log("pending_source_activity_seen", {
          chat_id: String(chatId),
          source_name: pendingSources.get(String(chatId)),
          message_id: Number(event.message?.id) || null
        });
        return; // Presence check only: do not store message content before approval.
      }
      await saveIncomingMessage(event);
    } catch (error) {
      log("message_store_failed", { error: error.message });
    }
  }, new NewMessage({ incoming: true }));

  ready = true;
  log("telegram_connected_read_only", { approved_sources: approvedSources.size });

  // Purge only raw queue rows older than 24h and unlinked raw messages.
  // Messages referenced by published trips are deliberately retained.
  await cleanupExpiredRawMessages();
  await processPendingQueue();

  const cleanupTimer = setInterval(() => {
    cleanupExpiredRawMessages().catch(error => {
      log("raw_message_cleanup_failed", { error: String(error?.message || error).slice(0, 240) });
    });
  }, 60 * 60_000);
  cleanupTimer.unref?.();

  const queueTimer = setInterval(() => {
    processPendingQueue().catch(error => {
      log("queue_poll_failed", { error: String(error?.message || error).slice(0, 240) });
    });
  }, 30_000);
  queueTimer.unref?.();

  const refreshTimer = setInterval(async () => {
    try {
      await discoverPublicGroups();
      await refreshSources();
    } catch (error) {
      log("source_refresh_failed", { error: error.message });
    }
  }, Math.max(refreshMs, 5 * 60_000));
  refreshTimer.unref?.();
}

main().catch(error => {
  log("startup_failed", { error: error.message });
  process.exit(1);
});