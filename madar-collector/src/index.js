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

// The collector only performs basic safety checks (non-empty text and approved source).
// Do not guess whether a message is a trip request here. Forward it to the Worker AI
// classifier so it can distinguish customer requests from captain ads and ordinary chat.
function classifyTripRequest(messageText) {
  if (!String(messageText || "").trim()) return { accepted: false, reason: "empty" };
  return { accepted: true, reason: "queued_for_ai_review" };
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

  const classification = classifyTripRequest(text);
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

  // All non-empty messages from approved sources with a verified PeerUser identity
  // reach the Worker. Username contacts use t.me; users without usernames use a Telegram-ID deep link.
  // The Worker AI classifies the original text without rewriting it.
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

  const response = await fetch(process.env.MADAR_INGEST_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Madar-Ingest-Secret": serviceKey
    },
    body: JSON.stringify(candidate),
    signal: AbortSignal.timeout(20_000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Trip review endpoint returned ${response.status}`);
  }

  log("candidate_reviewed", {
    chat_id: chatId,
    message_id: messageId,
    sender_verified: true,
    accepted: result.accepted === true,
    reason: result.reason || null,
    trip_id: result.trip_id || null,
    delivery_enabled: result.delivery_enabled === true
  });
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
